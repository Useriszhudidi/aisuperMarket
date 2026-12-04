import { createHash } from "node:crypto";
import { Prisma, type RefundStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import type { RefundIntent, RefundObservation, RefundResult } from "@/lib/payments/types";
import { audit, canOperateFulfillment, fulfillmentOrder, trustedPayment, withFulfillmentOrder, type FulfillmentOrder, type Tx } from "@/server/fulfillment/transaction";
import { canManageFunds, manualChannel, manualRefundEnabled, mockMerchant, mockPaymentEnabled } from "@/server/payments/config";
import { assertMockEnabled, MockPaymentProvider } from "@/server/payments/mock";
import { lockOrder } from "@/server/orders/lock";
import { hasProcurementConflict } from "./support";

const currentAttempt = { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 } as const;

function refundScope(id: string, buyerId?: string) {
  return db.refund.findFirst({ where: { id, requesterId: buyerId }, select: { orderId: true } });
}

async function scope(id: string, buyerId?: string) {
  const found = await refundScope(id, buyerId);
  if (!found) throw new HttpError(404, "退款申请不存在。");
  return found;
}

function assertChannel(provider: string, merchantRef: string) {
  if (provider === "mock") {
    assertMockEnabled();
    if (merchantRef !== mockMerchant) throw new HttpError(409, "模拟商户不匹配。");
  } else if (provider !== "manual" || !manualRefundEnabled || manualChannel?.merchantRef !== merchantRef) {
    throw new HttpError(409, "正式退款渠道尚未启用或与原入账商户不一致。");
  }
}

function refundPayment(order: FulfillmentOrder, refund: { paymentReceiptId: string | null; amountCents: number | null; simulated: boolean }) {
  const payment = trustedPayment(order);
  const receipt = payment.receipt;
  if (!receipt || receipt.id !== refund.paymentReceiptId || receipt.amountCents !== refund.amountCents || payment.simulated !== refund.simulated) {
    throw new HttpError(409, "原入账或整单可退金额无法核对，请转人工核查。");
  }
  return receipt;
}

type Decision = { action: "approve" | "reject" | "suggest"; note: string };
export async function decideRefund(actorId: string, id: string, input: Decision) {
  const { orderId } = await scope(id);
  const access = input.action === "suggest" ? canOperateFulfillment : canManageFunds;
  return withFulfillmentOrder(actorId, orderId, access, async (tx, order) => {
    const refund = await tx.refund.findUniqueOrThrow({ where: { id } });
    if (input.action === "suggest") {
      if (!["REQUESTED", "APPROVED", "FAILED"].includes(refund.status)) throw new HttpError(409, "当前阶段不可登记处理建议。");
      await tx.refundEvent.create({ data: { refundId: id, actorId, action: "SUGGEST", internalNote: input.note } });
      await audit(tx, actorId, "refund", id, "SUGGEST");
      return { status: refund.status };
    }

    const status = input.action === "approve" ? "APPROVED" : "REJECTED";
    if (refund.status === status) return { status, replayed: true };
    if (refund.status !== "REQUESTED" && !(input.action === "reject" && refund.status === "APPROVED")) {
      throw new HttpError(409, "退款状态已变更。");
    }
    if (input.action === "approve") {
      refundPayment(order, refund);
      if (hasProcurementConflict(order)) throw new HttpError(409, "请先核实已开始采购的外部结果。");
    }
    await tx.refund.update({ where: { id }, data: { status } });
    await tx.refundEvent.create({ data: { refundId: id, actorId, action: input.action.toUpperCase(), status,
      publicNote: status === "REJECTED" ? input.note : undefined, internalNote: status === "APPROVED" ? input.note : undefined } });
    await audit(tx, actorId, "refund", id, input.action.toUpperCase(), { status, amountCents: refund.amountCents });
    return { status };
  });
}

export async function withdrawRefund(buyerId: string, id: string) {
  const { orderId } = await scope(id, buyerId);
  return withFulfillmentOrder(buyerId, orderId, "owner", async (tx) => {
    const refund = await tx.refund.findUniqueOrThrow({ where: { id } });
    if (refund.status === "WITHDRAWN") return { status: refund.status, replayed: true };
    if (!["REQUESTED", "APPROVED"].includes(refund.status)) throw new HttpError(409, "退款已进入渠道处理，暂不能撤销。");
    await tx.refund.update({ where: { id }, data: { status: "WITHDRAWN" } });
    await tx.refundEvent.create({ data: { refundId: id, actorId: buyerId, action: "WITHDRAW", status: "WITHDRAWN" } });
    await audit(tx, buyerId, "refund", id, "WITHDRAW");
    return { status: "WITHDRAWN" as const };
  });
}

type Prepared = { status: RefundStatus; send?: boolean; provider?: string; intent?: RefundIntent };

export async function prepareRefund(actorId: string, id: string, requestKey: string, definitivelyFailedKey?: string): Promise<Prepared> {
  const { orderId } = await scope(id);
  return withFulfillmentOrder(actorId, orderId, canManageFunds, async (tx, order) => {
    const refund = await tx.refund.findUniqueOrThrow({ where: { id }, include: { attempts: { ...currentAttempt, orderBy: [...currentAttempt.orderBy] } } });
    const receipt = refundPayment(order, refund);
    assertChannel(receipt.provider, receipt.merchantRef);
    const toIntent = (key: string): RefundIntent => ({ requestKey: key, orderId, merchantRef: receipt.merchantRef,
      originalExternalRef: receipt.externalRef, amountCents: receipt.amountCents, currencyCode: order.currency });

    const previous = await tx.refundAttempt.findUnique({ where: { requestKey } });
    if (previous && previous.refundId !== id) throw new HttpError(409, "该退款请求编号已使用。");
    if (refund.status === "SUCCEEDED") return { status: refund.status };
    if (previous || refund.status === "PROCESSING") {
      const active = refund.attempts[0];
      return { status: refund.status, provider: receipt.provider, intent: active ? toIntent(active.requestKey) : undefined };
    }
    if (!["APPROVED", "FAILED"].includes(refund.status)) throw new HttpError(409, "退款须经审批后执行。");
    if (hasProcurementConflict(order)) throw new HttpError(409, "采购结果待核查，暂不能执行退款。");
    if (await tx.refundTransfer.count({ where: { refundId: id } })) throw new HttpError(409, "已存在退款支出，请先核对渠道流水。");
    if (refund.status === "FAILED") {
      const latest = refund.attempts[0];
      const failure = latest && await tx.refundEvent.findFirst({
        where: { attemptId: latest.id, outcome: "FAILED", issue: null }, select: { id: true },
      });
      if (!latest || latest.status !== "FAILED" || !failure ||
          (receipt.provider === "mock" && definitivelyFailedKey !== latest.requestKey)) {
        throw new HttpError(409, "请先核实原退款操作已确定失败。");
      }
    }
    const attempt = await tx.refundAttempt.create({ data: { refundId: id, requestKey, provider: receipt.provider, merchantRef: receipt.merchantRef } });
    await tx.refund.update({ where: { id }, data: { status: "PROCESSING" } });
    await tx.refundEvent.create({ data: { refundId: id, actorId, attemptId: attempt.id,
      action: refund.status === "FAILED" ? "RETRY" : "EXECUTE", status: "PROCESSING" } });
    await audit(tx, actorId, "refund", id, "PREPARE_CHANNEL", { attemptId: attempt.id, amountCents: receipt.amountCents });
    return { status: "PROCESSING", send: true, provider: receipt.provider, intent: toIntent(requestKey) };
  });
}

function attemptFor(key: string) {
  return db.refundAttempt.findUnique({ where: { requestKey: key }, select: { refund: { select: { id: true, orderId: true } } } });
}

type ObservationSource = { provider: string; actorId?: string; evidenceRef?: string };
const digestOf = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function applyObservation(tx: Tx, order: FulfillmentOrder, id: string, observation: RefundObservation, source: ObservationSource) {
  const refund = await tx.refund.findUniqueOrThrow({ where: { id } });
  const receipt = refundPayment(order, refund);
  assertChannel(receipt.provider, receipt.merchantRef);
  const { merchantRef, requestKey, status: outcome, externalRef, amountCents, currencyCode, originalExternalRef } = observation;
  const attempt = await tx.refundAttempt.findUniqueOrThrow({ where: { requestKey } });
  const eventKey = digestOf(observation);
  const key = { provider: source.provider, merchantRef, eventKey };
  const recorded = await tx.refundEvent.findUnique({ where: { provider_merchantRef_eventKey: key }, select: { refundId: true } });
  if (recorded) {
    if (recorded.refundId !== id) throw new HttpError(409, "退款事件归属冲突。");
    return { status: refund.status, replayed: true };
  }
  const scoped = source.provider === attempt.provider && merchantRef === attempt.merchantRef && receipt.merchantRef === merchantRef;
  const identityMatches = scoped && observation.orderId === order.id && receipt.externalRef === originalExternalRef;
  const occurredAt = new Date(observation.occurredAt);
  const timeMatches = occurredAt >= attempt.createdAt && occurredAt <= new Date();
  const moneyMatches = amountCents === refund.amountCents && currencyCode === refund.currency;
  const transferKey = { provider: source.provider, merchantRef, externalRef };
  const transfer = outcome === "SUCCEEDED" ? await tx.refundTransfer.findUnique({
    where: { provider_merchantRef_externalRef: transferKey },
    select: { refundId: true, credited: true, amountCents: true, currencyCode: true, originalExternalRef: true },
  }) : null;
  if (transfer && transfer.refundId === id && identityMatches && moneyMatches &&
      transfer.amountCents === amountCents && transfer.currencyCode === currencyCode && transfer.originalExternalRef === originalExternalRef) {
    return { status: refund.status, replayed: true };
  }

  const active = refund.status === "PROCESSING" && (attempt.status === "PENDING" || attempt.status === "UNKNOWN");
  const issue = !scoped ? "CHANNEL_MISMATCH" : !identityMatches ? "PAYMENT_MISMATCH" : !moneyMatches ? "AMOUNT_OR_CURRENCY_MISMATCH"
    : !timeMatches ? "TIME_MISMATCH" : transfer ? "DUPLICATE_TRANSFER"
    : !active && outcome === "SUCCEEDED" ? "LATE_OR_EXTRA_TRANSFER" : null;
  const nextStatus: RefundStatus = !issue && active && (outcome === "SUCCEEDED" || outcome === "FAILED") ? outcome : refund.status;
  const event = await tx.refundEvent.create({ data: {
    ...key, refundId: id, attemptId: attempt.id, actorId: source.actorId, evidenceRef: source.evidenceRef,
    action: "CHANNEL", digest: eventKey, outcome, issue, status: nextStatus !== refund.status ? nextStatus : undefined,
  } });
  if (outcome === "SUCCEEDED" && scoped && !transfer) {
    await tx.refundTransfer.create({ data: {
      ...transferKey, refundId: id, eventId: event.id, amountCents, currencyCode, originalExternalRef,
      credited: nextStatus === "SUCCEEDED" && !issue && active, simulated: refund.simulated, occurredAt,
    } });
  }
  if (!issue && active) {
    await tx.refundAttempt.update({ where: { id: attempt.id }, data: { status: outcome } });
    if (nextStatus !== refund.status) await tx.refund.update({ where: { id }, data: { status: nextStatus } });
  }
  if (source.actorId) await audit(tx, source.actorId, "refund", id, "VERIFY_CHANNEL", {
    status: nextStatus, amountCents, ...(issue ? { issue } : {}),
  });
  return { status: nextStatus };
}

export async function verifyManualRefund(actorId: string, id: string, observation: RefundObservation, evidenceRef: string) {
  if (!manualRefundEnabled) throw new HttpError(409, "正式退款渠道尚未启用。");
  const located = await attemptFor(observation.requestKey);
  if (!located || located.refund.id !== id) throw new HttpError(404, "退款操作不存在。");
  return withFulfillmentOrder(actorId, located.refund.orderId, canManageFunds, (tx, order) =>
    applyObservation(tx, order, id, observation, { provider: "manual", actorId, evidenceRef }));
}

export async function receiveMockRefund(rawBody: string, signature: string | null) {
  const observation = await new MockPaymentProvider().verifyRefundNotification(rawBody, signature);
  return recordMock(observation);
}

async function recordMock(observation: RefundObservation, actorId?: string) {
  assertMockEnabled();
  const located = await attemptFor(observation.requestKey);
  if (!located) throw new HttpError(404, "退款操作不存在。");
  if (actorId) {
    return withFulfillmentOrder(actorId, located.refund.orderId, canManageFunds, (tx, order) =>
      applyObservation(tx, order, located.refund.id, observation, { provider: "mock", actorId }));
  }
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        if (!await lockOrder(tx, located.refund.orderId)) throw new HttpError(404, "订单不存在。");
        const order = await tx.order.findUniqueOrThrow({ where: { id: located.refund.orderId }, select: fulfillmentOrder });
        return applyObservation(tx, order, located.refund.id, observation, { provider: "mock" });
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !["P2034", "P2002"].includes(error.code) || attempt === 3) throw error;
    }
  }
}

async function currentOperation(actorId: string, id: string) {
  const { orderId } = await scope(id);
  return withFulfillmentOrder(actorId, orderId, canManageFunds, async (tx, order) => {
    const refund = await tx.refund.findUniqueOrThrow({ where: { id }, select: { status: true, simulated: true,
      attempts: { ...currentAttempt, orderBy: [...currentAttempt.orderBy], select: { requestKey: true, provider: true } } } });
    if (refund.simulated) assertMockEnabled();
    if (order.status === "CANCELLED") throw new HttpError(409, "取消订单的异常入账不能进入正常退款。");
    return { status: refund.status, attempt: refund.attempts[0] };
  });
}

async function markUnknown(actorId: string, id: string, key: string) {
  const { orderId } = await scope(id);
  return withFulfillmentOrder(actorId, orderId, canManageFunds, async (tx) => {
    const attempt = await tx.refundAttempt.findUniqueOrThrow({ where: { requestKey: key } });
    if (attempt.refundId !== id) throw new HttpError(409, "退款操作归属冲突。");
    const refund = await tx.refund.findUniqueOrThrow({ where: { id }, select: { status: true } });
    if (refund.status === "PROCESSING" && attempt.status === "PENDING") {
      await tx.refundAttempt.update({ where: { id: attempt.id }, data: { status: "UNKNOWN" } });
      await tx.refundEvent.create({ data: { refundId: id, actorId, attemptId: attempt.id, action: "QUERY_UNKNOWN", outcome: "UNKNOWN" } });
    }
    return { status: refund.status, pending: refund.status === "PROCESSING" };
  });
}

export async function queryMockRefund(actorId: string, id: string) {
  const { attempt } = await currentOperation(actorId, id);
  if (!attempt || attempt.provider !== "mock") throw new HttpError(409, "当前退款没有模拟渠道流水。");
  const result = await new MockPaymentProvider().queryRefund(attempt.requestKey);
  return "requestKey" in result ? recordMock(result, actorId) : markUnknown(actorId, id, attempt.requestKey);
}

export async function executeRefund(actorId: string, id: string, requestKey: string) {
  const provider = new MockPaymentProvider();
  const current = await currentOperation(actorId, id);
  let verifiedFailure: string | undefined;
  if (current.status === "FAILED" && current.attempt?.provider === "mock") {
    const checked = await provider.queryRefund(current.attempt.requestKey);
    if (!("requestKey" in checked) || checked.status !== "FAILED") {
      if ("requestKey" in checked) await recordMock(checked, actorId);
      throw new HttpError(409, "原退款结果尚未确认为失败，请查询原流水。");
    }
    await recordMock(checked, actorId);
    verifiedFailure = checked.requestKey;
  }
  const prepared = await prepareRefund(actorId, id, requestKey, verifiedFailure);
  if (!prepared.intent || prepared.provider !== "mock") return { status: prepared.status };
  let observed: RefundResult;
  try {
    observed = prepared.send ? await provider.refund(prepared.intent) : await provider.queryRefund(prepared.intent.requestKey);
  } catch {
    return markUnknown(actorId, id, prepared.intent.requestKey);
  }
  return "requestKey" in observed ? recordMock(observed, actorId) : markUnknown(actorId, id, prepared.intent.requestKey);
}

export const refundChannelOpen = (provider: string, merchantRef: string) =>
  provider === "mock" ? mockPaymentEnabled && merchantRef === mockMerchant
    : provider === "manual" && manualRefundEnabled && manualChannel?.merchantRef === merchantRef;
