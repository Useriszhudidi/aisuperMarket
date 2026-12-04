import type { z } from "zod";
import type { DeliveryInput, recipientInput } from "@/lib/fulfillment/validation";
import { checkProcurementOffer } from "@/server/payments/fulfillment";
import { HttpError } from "@/lib/http";
import { openSealed, seal } from "./crypto";
import { audit, blockFulfillment, trustedPayment, withFulfillmentOrder } from "./transaction";

const recipientScope = (orderId: string) => `recipient:${orderId}`;
const versionScope = (orderId: string, requestId: string) => `delivery:${orderId}:${requestId}`;

export async function recordDelivery(actorId: string, orderId: string, input: DeliveryInput) {
  return withFulfillmentOrder(actorId, orderId, "staff", async (tx, order) => {
    const payment = trustedPayment(order);
    const kind = order.item?.deliveryKind;
    if (!kind || order.procurement?.status !== "PURCHASED") throw new HttpError(409, "请先确认采购或合法自有服务履约。");

    const previous = await tx.delivery.findUnique({ where: { orderId }, include: {
      versions: { orderBy: { version: "desc" }, take: 1, select: { version: true, event: true, occurredAt: true, carrier: true, trackingRef: true } },
    } });
    if (previous) {
      const replay = await tx.deliveryVersion.findUnique({
        where: { deliveryId_requestId: { deliveryId: previous.id, requestId: input.requestId } },
        select: { id: true, actorId: true },
      });
      if (replay) {
        if (replay.actorId !== actorId) throw new HttpError(409, "该记录请求已使用。");
        return { id: replay.id, replayed: true };
      }
    }

    const blocked = blockFulfillment(order);
    if (blocked) throw new HttpError(409, blocked);
    const released = await tx.refund.findFirst({ where: { orderId, status: { in: ["REJECTED", "WITHDRAWN"] } }, select: { id: true } });
    if (released) {
      const purchased = await tx.procurementAttempt.findFirst({ where: { procurementId: order.procurement.id, status: "PURCHASED" },
        select: { supplierOfferId: true, actualCostCents: true } });
      if (!purchased || !order.item || "reason" in await checkProcurementOffer(tx,
        { ...order.item, supplierOfferId: purchased.supplierOfferId }, new Date(), payment.simulated, purchased.actualCostCents ?? undefined)) {
        throw new HttpError(409, "退款解除后供货资格需重新核查。");
      }
    }
    const { event, secretKind, secret, evidenceRef, instructions } = input;
    const supplement = event === "SUPPLEMENT";
    if (order.status !== "OPEN" && !(order.status === "COMPLETED" && supplement)) throw new HttpError(409, "订单当前不可交付。");
    if (supplement ? !previous || previous.status === "PENDING" : previous && previous.status !== "PENDING") {
      throw new HttpError(409, "请核对交付状态；已有交付可添加补交付记录。");
    }
    const last = previous?.versions[0];
    const logistics = event === "SHIPPED" || event === "SIGNED";
    if ((logistics && kind !== "PHYSICAL") || (!logistics && !supplement && kind === "PHYSICAL") ||
        (event === "MILESTONE" && kind !== "CUSTOM_PROJECT") ||
        (event === "SHIPPED" && (last || !input.trackingRef || !input.carrier)) ||
        (event === "SIGNED" && (last?.event !== "SHIPPED" || !evidenceRef)) ||
        (!logistics && (input.trackingRef || input.carrier)) || (event === "SIGNED" && (input.trackingRef || input.carrier))) {
      throw new HttpError(400, "该交付类型的阶段或物流资料无效。");
    }
    if ((secretKind === "ACTIVATION_CODE" && kind !== "LICENSE") ||
        (secretKind === "DIGITAL_MATERIAL" && kind !== "DIGITAL") ||
        ((event === "MILESTONE" || logistics) && secret) ||
        (event === "HANDOVER" && (kind === "LICENSE" || kind === "DIGITAL" || kind === "API_CREDITS") && !instructions && !secret)) {
      throw new HttpError(400, "请填写对应交付资料或供应商直接授权后的使用说明。");
    }
    const now = new Date();
    const occurredAt = input.occurredAt ? new Date(input.occurredAt) : now;
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (occurredAt < order.createdAt || occurredAt > now || (last && occurredAt < last.occurredAt) || (expiresAt && expiresAt <= occurredAt)) {
      throw new HttpError(400, "请核对交付时间和有效期。");
    }

    const delivery = previous ?? await tx.delivery.create({ data: { orderId, kind, simulated: payment.simulated } });
    const version = await tx.deliveryVersion.create({ data: {
      deliveryId: delivery.id, version: (last?.version ?? 0) + 1, actorId, requestId: input.requestId,
      event, summary: input.summary, instructions, expiresAt, occurredAt, evidenceRef,
      carrier: input.carrier ?? (event === "SIGNED" ? last?.carrier : undefined),
      trackingRef: input.trackingRef ?? (event === "SIGNED" ? last?.trackingRef : undefined),
      secretKind, sealed: secret ? seal(secret, versionScope(orderId, input.requestId)) : undefined,
    }, select: { id: true, version: true } });
    if (event === "HANDOVER" || event === "SIGNED") {
      await tx.delivery.update({ where: { id: delivery.id }, data: { status: "DELIVERED", deliveredAt: occurredAt } });
    }
    await audit(tx, actorId, "delivery", delivery.id, event, { version: version.version, simulated: payment.simulated });
    return { id: version.id };
  });
}

export async function acceptDelivery(actorId: string, orderId: string, versionId: string) {
  return withFulfillmentOrder(actorId, orderId, "owner", async (tx, order) => {
    const delivery = await tx.delivery.findUnique({ where: { orderId }, include: {
      versions: { orderBy: { version: "desc" }, take: 1, select: { id: true } },
    } });
    if (delivery?.status === "ACCEPTED" && delivery.acceptedVersionId === versionId) return { accepted: true, replayed: true };
    trustedPayment(order);
    const blocked = blockFulfillment(order);
    if (blocked) throw new HttpError(409, blocked);
    if (delivery?.status !== "DELIVERED" || delivery.versions[0]?.id !== versionId ||
        order.status !== "OPEN" || order.procurement?.status !== "PURCHASED") {
      throw new HttpError(409, "交付状态已变化，请刷新并核对最新交付。");
    }
    const acceptedAt = new Date();
    await tx.delivery.update({ where: { id: delivery.id }, data: { status: "ACCEPTED", acceptedAt, acceptedVersionId: versionId } });
    await tx.order.update({ where: { id: orderId }, data: { status: "COMPLETED" } });
    await audit(tx, actorId, "delivery", delivery.id, "ACCEPT", { versionId });
    return { accepted: true };
  });
}

export async function saveRecipient(actorId: string, orderId: string, input: z.infer<typeof recipientInput>) {
  return withFulfillmentOrder(actorId, orderId, "owner", async (tx, order) => {
    trustedPayment(order);
    if (order.item?.deliveryKind !== "PHYSICAL" || order.status !== "OPEN" || blockFulfillment(order) || !order.procurement ||
        await tx.procurementAttempt.count({ where: { procurementId: order.procurement.id } })) {
      throw new HttpError(409, "当前订单无法修改收货资料。");
    }
    const sealed = seal(JSON.stringify({ name: input.name, phone: input.phone, address: input.address }), recipientScope(orderId));
    await tx.deliveryRecipient.upsert({ where: { orderId }, create: { orderId, sealed }, update: { sealed, confirmedAt: new Date() } });
    await audit(tx, actorId, "order", orderId, "CONFIRM_RECIPIENT");
    return { confirmed: true };
  });
}

export async function readRecipient(actorId: string, orderId: string) {
  return withFulfillmentOrder(actorId, orderId, "staff", async (tx, order, role) => {
    trustedPayment(order);
    if (order.item?.deliveryKind !== "PHYSICAL" || !order.procurement ||
        !["PROCESSING", "PURCHASED"].includes(order.procurement.status) || blockFulfillment(order) ||
        await tx.delivery.count({ where: { orderId, status: { in: ["DELIVERED", "ACCEPTED"] } } })) {
      throw new HttpError(404, "收货资料暂不可用。");
    }
    const attempt = await tx.procurementAttempt.findFirst({ where: {
      procurementId: order.procurement.id, status: order.procurement.status === "PROCESSING" ? "STARTED" : "PURCHASED",
      ...(role === "ADMIN" ? {} : { operatorId: actorId }),
    }, select: { id: true } });
    const data = attempt && await tx.deliveryRecipient.findUnique({ where: { orderId } });
    if (!data) throw new HttpError(404, "收货资料暂不可用。");
    const result = openSealed(data.sealed, recipientScope(orderId));
    await audit(tx, actorId, "order", orderId, "READ_RECIPIENT", { attemptId: attempt.id });
    return JSON.parse(result) as { name: string; phone: string; address: string };
  });
}

export async function readDeliverySecret(actorId: string, orderId: string, versionId: string) {
  return withFulfillmentOrder(actorId, orderId, "owner", async (tx, order) => {
    const payment = trustedPayment(order);
    const row = await tx.deliveryVersion.findFirst({ where: { id: versionId, delivery: { orderId, simulated: payment.simulated } },
      select: { secretKind: true, sealed: true, requestId: true, expiresAt: true } });
    if (!row?.sealed || !row.secretKind || (row.expiresAt && row.expiresAt <= new Date()) ||
        order.refunds.some(({ status }) => status === "SUCCEEDED")) throw new HttpError(404, "交付资料不存在或已失效。");
    const value = openSealed(row.sealed, versionScope(orderId, row.requestId));
    await audit(tx, actorId, "delivery-version", versionId, "READ_PROTECTED", { kind: row.secretKind });
    return { kind: row.secretKind, value };
  });
}

export { requestRefundReview } from "@/server/aftercare/support";
