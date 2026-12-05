import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { createOrderFromSnapshot } from "@/server/orders/write";
import { quoteSupply } from "./quote-fixture";

type Purchase = Awaited<ReturnType<typeof reportOrder>>;
const evidence = "ISOLATED-TEST-ONLY";
const later = (time: Date, minutes: number) => new Date(+time + minutes * 60_000);
export const identifiers = () => ({ externalRef: randomUUID(), eventKey: randomUUID() });

export async function reportOrder(input: {
  placed: Date; pay?: Date; amount: number; demo?: boolean; itemName?: string; buyerId?: string;
  cost?: number; expenseDate?: Date | null; fee?: number; delivered?: boolean;
}) {
  const { placed, pay, amount, demo = false, itemName } = input;
  const [supply, buyerId] = await Promise.all([
    quoteSupply(demo), input.buyerId ?? db.user.create({ data: {
      email: `report-buyer-${randomUUID()}@example.test`, name: "财务隔离验收客户", isDemo: demo, createdAt: placed,
    }, select: { id: true } }).then(({ id }) => id),
  ]);
  const provider = demo ? "mock" : "manual";
  const merchantRef = demo ? "local-development" : evidence;
  const actor = await db.user.create({ data: { role: "FINANCE", name: "只读报表验收员", email: `report-staff-${randomUUID()}@example.test` } });
  return db.$transaction(async (tx) => {
    const expiresAt = later(placed, 30);
    const { id } = await createOrderFromSnapshot(tx, buyerId, randomUUID(), "a".repeat(64), {
      customer: { skuId: supply.sku.id, productSlug: supply.product.slug, productName: itemName ?? "隔离样例",
        skuCode: supply.sku.code, skuName: supply.sku.name, currency: "CNY", unitPriceCents: amount, quantity: 1,
        billingKind: "PROJECT", billingLabel: "项目", deliveryKind: "CUSTOM_PROJECT", delivery: "演示交付",
        timing: "两天", limits: "隔离验证", refundTerms: "模拟退款条款", refundPolicyVersion: "TEST-1" },
      supply: { supplierOfferId: supply.offer.id, supplierName: "隔离供应商", supplierOfferLabel: supply.offer.label,
        estimatedCostCents: 4000, supplyLeadTime: "两天", supplyValidUntil: later(placed, 100_000) },
      now: placed, expiresAt,
    });
    const order = await tx.order.findUniqueOrThrow({ where: { id } });
    if (!pay) return { order, buyerId, provider, merchantRef, actor, receipt: null, spendId: null, supply };
    const keys = identifiers();
    const payment = await tx.payment.create({ data: { provider, orderId: id, externalRef: keys.externalRef, status: "SUCCEEDED",
      receivedCents: amount, verifiedAt: pay, createdAt: pay } });
    const event = await tx.paymentEvent.create({ data: { ...keys, provider, merchantRef, orderId: id, claimedOrderId: id,
      orderNumber: order.number, outcome: "VERIFIED", state: "SUCCEEDED", amountCents: amount, currencyCode: "CNY",
      receivedAt: pay, createdAt: pay, payloadDigest: "d".repeat(64) } });
    const receipt = await tx.paymentReceipt.create({ data: { provider, merchantRef, externalRef: keys.externalRef,
      paymentId: payment.id, firstEventId: event.id, amountCents: amount, currencyCode: "CNY", receivedAt: pay, createdAt: pay } });
    const task = await tx.procurement.create({ data: { orderId: id, paymentId: payment.id, supplierOfferId: supply.offer.id, createdAt: pay } });
    let spendId = null as string | null;
    if (input.cost !== undefined) {
      const time = input.expenseDate ?? later(pay, 7);
      const attempt = await tx.procurementAttempt.create({ data: { procurementId: task.id, requestId: randomUUID(), supplierOfferId: supply.offer.id,
        supplierId: supply.offer.supplierId, supplierName: "隔离供应商", offerLabel: supply.offer.label, plannedCostCents: input.cost,
        simulated: demo, selfFulfilled: false, operatorId: actor.id, createdAt: pay } });
      await tx.procurement.update({ where: { id: task.id }, data: { status: "PROCESSING" } });
      const externalOrderRef = randomUUID();
      await tx.procurementAttempt.update({ where: { id: attempt.id }, data: {
        status: "PURCHASED", actualCostCents: input.cost, externalOrderRef, evidenceRef: evidence, eta: later(time, 1000),
        endedAt: time, reviewerId: actor.id,
      } });
      const spend = await tx.procurementSpend.create({ data: {
        procurementId: task.id, attemptId: attempt.id, supplierId: supply.offer.supplierId, actorId: actor.id, amountCents: input.cost,
        externalOrderRef, evidenceRef: evidence, simulated: demo, occurredAt: input.expenseDate, createdAt: time,
      } });
      spendId = spend.id;
      await tx.procurement.update({ where: { id: task.id }, data: { status: "PURCHASED", purchasedAt: time, actualCostCents: demo ? null : input.cost } });
      if (input.delivered) await finish(tx, id, actor.id, demo, later(time, 5));
    }
    if (input.fee !== undefined) await tx.paymentFeeEntry.create({ data: {
      receiptId: receipt.id, actorId: actor.id, provider, merchantRef, externalRef: randomUUID(),
      kind: "CHARGED", amountCents: input.fee, evidenceRef: evidence, simulated: demo, occurredAt: pay, createdAt: pay,
    } });
    return { order, buyerId, provider, merchantRef, actor, receipt, spendId, supply };
  });
}

async function finish(tx: Prisma.TransactionClient, id: string, actorId: string, simulated: boolean, at: Date) {
  const delivery = await tx.delivery.create({ data: { kind: "CUSTOM_PROJECT", orderId: id, simulated, createdAt: at } });
  const version = await tx.deliveryVersion.create({ data: {
    deliveryId: delivery.id, requestId: randomUUID(), version: 1, event: "HANDOVER", actorId, summary: "隔离交付", occurredAt: at, createdAt: at,
  } });
  await tx.delivery.update({ where: { id: delivery.id }, data: { status: "DELIVERED", deliveredAt: at } });
  await tx.delivery.update({ where: { id: delivery.id }, data: { status: "ACCEPTED", acceptedAt: at, acceptedVersionId: version.id } });
  await tx.order.update({ where: { id }, data: { status: "COMPLETED" } });
}

export async function reportRefund(fixture: Purchase, at: Date, options: { recovered?: number; fee?: number; abnormal?: boolean } = {}) {
  const { provider, merchantRef, actor, order, buyerId, spendId, receipt, supply } = fixture;
  if (!receipt) throw new Error("Fixture requires receipt");
  const simulated = provider === "mock";
  await db.$transaction(async (tx) => {
    const refund = await tx.refund.create({ data: { orderId: order.id, requesterId: buyerId, paymentReceiptId: receipt.id,
      amountCents: order.totalCents, reason: "QUALITY", simulated, createdAt: at } });
    await tx.refund.update({ where: { id: refund.id }, data: { status: "APPROVED" } });
    const intention = await tx.refundAttempt.create({ data: { refundId: refund.id, requestKey: randomUUID(), provider, merchantRef, createdAt: at } });
    await tx.refund.update({ where: { id: refund.id }, data: { status: "PROCESSING" } });
    const transfer = async (credited: boolean) => {
      const event = await tx.refundEvent.create({ data: { refundId: refund.id, attemptId: intention.id, provider, merchantRef,
        outcome: "SUCCEEDED", action: "CHANNEL", status: credited ? "SUCCEEDED" : undefined,
        issue: credited ? undefined : "AMOUNT_OR_CURRENCY_MISMATCH", createdAt: at } });
      await tx.refundTransfer.create({ data: { refundId: refund.id, eventId: event.id, credited, simulated, provider,
        merchantRef, externalRef: randomUUID(), originalExternalRef: receipt.externalRef,
        amountCents: credited ? order.totalCents : 300, currencyCode: credited ? "CNY" : "USD", occurredAt: at, createdAt: at } });
    };
    await transfer(true);
    await tx.refund.update({ where: { id: refund.id }, data: { status: "SUCCEEDED" } });
    if (options.abnormal) await transfer(false);
    if (options.recovered && spendId) await tx.supplierRecovery.create({ data: {
      spendId, supplierId: supply.offer.supplierId, actorId: actor.id, amountCents: options.recovered, externalRef: randomUUID(),
      evidenceRef: evidence, simulated, receivedAt: at, createdAt: at,
    } });
    if (options.fee) await tx.paymentFeeEntry.create({ data: {
      receiptId: receipt.id, actorId: actor.id, provider, merchantRef, externalRef: randomUUID(),
      kind: "RECOVERED", amountCents: options.fee, evidenceRef: evidence, simulated, occurredAt: at, createdAt: at,
    } });
  });
}

export async function abnormalReceipt(fixture: Purchase, reason: "DUPLICATE_PAYMENT" | "LATE_PAYMENT" | "CURRENCY_MISMATCH",
  cents: number, currencyCode: string, at: Date) {
  const { order, provider, merchantRef } = fixture;
  await db.$transaction(async (tx) => {
    const keys = identifiers();
    const e = await tx.paymentEvent.create({ data: { ...keys, provider, merchantRef, orderId: order.id, claimedOrderId: order.id,
      orderNumber: order.number, state: "SUCCEEDED", outcome: "EXCEPTION", amountCents: cents, currencyCode,
      receivedAt: at, createdAt: at, payloadDigest: "f".repeat(64) } });
    await tx.paymentReceipt.create({ data: { provider, merchantRef, firstEventId: e.id, externalRef: keys.externalRef,
      amountCents: cents, currencyCode, receivedAt: at, createdAt: at } });
    await tx.paymentException.create({ data: { eventId: e.id, orderId: order.id, reason, createdAt: at } });
  });
}
