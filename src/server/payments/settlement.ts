import { createHash } from "node:crypto";
import { Prisma, type PaymentEventOutcome, type PaymentExceptionReason } from "@prisma/client";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { orderState } from "@/lib/orders/state";
import type { PaymentStatusObservation } from "@/lib/payments/types";
import { lockOrder } from "@/server/orders/lock";
import { canVerifyManual, manualChannel, mockMerchant } from "./config";
import { procurementHold } from "./fulfillment";
import { assertMockEnabled, MockPaymentProvider } from "./mock";
import { paymentSettlement } from "./wechat/protocol";
import type { VerifiedWeChatCapture } from "./wechat/provider";
import { manualInput, type ManualInput } from "./validation";

type Source = { provider: "mock"; digest: string } |
  { provider: "wechat" | "wechat_test"; digest: string; capture: VerifiedWeChatCapture } |
  { provider: "manual"; digest: string; reviewerId: string; evidenceType: string; evidenceRef: string };
type Tx = Prisma.TransactionClient;

const selection = {
  id: true, number: true, buyerId: true, status: true, expiresAt: true, createdAt: true,
  totalCents: true, currency: true,
  item: { select: { skuId: true, supplierOfferId: true, unitPriceCents: true, estimatedCostCents: true } },
  payments: { where: { status: { in: ["PENDING", "SUCCEEDED"] } }, select: { status: true } },
  paymentExceptions: { where: { resolvedAt: null }, select: { id: true } },
} satisfies Prisma.OrderSelect;

const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function eventFilter(provider: string, merchantRef: string, externalRef: string) {
  return { provider, merchantRef, externalRef };
}

async function paymentTransaction<T>(run: (tx: Tx) => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(run, { isolationLevel: "ReadCommitted", maxWait: 12_000, timeout: 12_000 });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !["P2002", "P2034"].includes(error.code)) throw error;
      if (attempt >= 4) throw new HttpError(409, "核验正在处理，请查询当前状态。");
    }
  }
}

async function authorizeManual(tx: Tx, reviewerId: string) {
  const reviewer = await tx.user.findUnique({ where: { id: reviewerId, status: "ACTIVE" }, select: { role: true } });
  if (!manualChannel || !reviewer || !canVerifyManual(reviewer.role, reviewerId)) throw new HttpError(403, "无权核验正式商户流水。");
  return manualChannel;
}

async function settle(observation: PaymentStatusObservation, source: Source) {
  const { merchantRef, externalRef, state, currencyCode, amountCents } = observation;
  const receivedAt = observation.receivedAt ? new Date(observation.receivedAt) : undefined;

  return paymentTransaction(async (tx) => {
    const locked = await lockOrder(tx, observation.orderId);
    const order = locked ? await tx.order.findUniqueOrThrow({ where: { id: observation.orderId }, select: selection }) : null;
    let scopeMerchant = mockMerchant;
    if (source.provider === "mock") assertMockEnabled();
    else if (source.provider === "manual") scopeMerchant = (await authorizeManual(tx, source.reviewerId)).merchantRef;
    const channelIntent = "capture" in source ? await tx.weChatPaymentIntent.findUnique({
      where: { orderId: observation.orderId }, include: { payment: { select: { status: true } } },
    }) : null;
    if ("capture" in source) {
      if (!order || !channelIntent || channelIntent.outTradeNo !== source.capture.outTradeNo ||
          channelIntent.merchantId !== merchantRef || channelIntent.appId !== source.capture.appId || channelIntent.isolated !== source.capture.isolated) {
        throw new HttpError(400, "微信支付订单或商户身份不匹配。");
      }
      scopeMerchant = channelIntent.merchantId;
    }

    const key = { provider: source.provider, merchantRef, eventKey: observation.eventKey };
    const latest = await tx.paymentEvent.findUnique({
      where: { provider_merchantRef_eventKey: key }, select: { outcome: true, payloadDigest: true },
    });
    if (latest?.payloadDigest === source.digest) return { outcome: latest.outcome, replayed: true };
    const keyConflict = Boolean(latest);
    if (keyConflict) {
      key.eventKey = `conflict-${source.digest}`;
      const collision = await tx.paymentEvent.findUnique({ where: { provider_merchantRef_eventKey: key }, select: { outcome: true } });
      if (collision) return { outcome: collision.outcome, replayed: true };
    }

    const lookup = { provider: source.provider, externalRef };
    const receipt = await tx.paymentReceipt.findUnique({
      where: { provider_externalRef: lookup },
      include: { firstEvent: { select: { claimedOrderId: true, orderNumber: true } } },
    });
    const existing = await tx.payment.findUnique({ where: { provider_externalRef: lookup }, select: { id: true, orderId: true, status: true } });
    const unknown = { orderId: order?.id, reason: "STATUS_UNKNOWN" as const, resolvedAt: null, event: eventFilter(source.provider, merchantRef, externalRef) };
    const now = new Date();
    let problem: PaymentExceptionReason | null = null;
    if (keyConflict) problem = "REFERENCE_CONFLICT";
    else if (merchantRef !== scopeMerchant) problem = "MERCHANT_MISMATCH";
    else if (receipt) {
      if (receipt.merchantRef !== merchantRef || receipt.firstEvent.claimedOrderId !== observation.orderId ||
          receipt.firstEvent.orderNumber !== observation.orderNumber ||
          (state === "SUCCEEDED" && (receipt.currencyCode !== currencyCode || receipt.amountCents !== amountCents))) problem = "REFERENCE_CONFLICT";
      else if ("capture" in source && source.capture.channelRefunded) problem = "STATUS_UNKNOWN";
    } else if (!order) problem = "UNKNOWN_ORDER";
    else if (observation.orderNumber !== order.number || (existing && existing.orderId !== order.id)) problem = "ORDER_MISMATCH";
    else if (state === "UNKNOWN") {
      if (!await tx.paymentException.findFirst({ where: unknown, select: { id: true } })) problem = "STATUS_UNKNOWN";
    } else if (state === "SUCCEEDED") {
      const placedAt = "capture" in source ? Math.floor(order.createdAt.getTime() / 1_000) * 1_000 : order.createdAt.getTime();
      if (!receivedAt || receivedAt.getTime() < placedAt || receivedAt > now) problem = "ORDER_MISMATCH";
      else if (currencyCode !== order.currency) problem = "CURRENCY_MISMATCH";
      else if (amountCents !== order.totalCents) problem = "AMOUNT_MISMATCH";
      else if (order.payments.some(({ status }) => status === "SUCCEEDED")) problem = "DUPLICATE_PAYMENT";
      else if (order.status !== "OPEN" || order.expiresAt <= receivedAt ||
          (channelIntent ? channelIntent.status === "CLOSED" || channelIntent.channelExpiresAt <= receivedAt : order.expiresAt <= now)) problem = "LATE_PAYMENT";
      else if ("capture" in source && source.capture.channelRefunded) problem = "STATUS_UNKNOWN";
      else if (!order.item || (existing && existing.status !== "PENDING")) problem = "REFERENCE_CONFLICT";
    }

    const accepted = !problem && !receipt && state === "SUCCEEDED" && order && order.item;
    const outcome: PaymentEventOutcome = problem ? "EXCEPTION" : accepted ? "VERIFIED" : "IGNORED";
    const event = await tx.paymentEvent.create({ data: {
      ...key, channelAmounts: "capture" in source ? source.capture.channelAmounts : undefined, externalRef, claimedOrderId: observation.orderId, orderNumber: observation.orderNumber,
      orderId: order?.id, state, currencyCode, amountCents, receivedAt, outcome, payloadDigest: source.digest,
      ...(source.provider === "manual" ? { reviewerId: source.reviewerId, evidenceRef: source.evidenceRef, evidenceType: source.evidenceType } : {}),
    }, select: { id: true } });

    let paymentId: string | undefined;
    if (accepted) {
      const paid = { status: "SUCCEEDED" as const, receivedCents: order.totalCents, verifiedAt: now };
      const pendingId = channelIntent?.payment.status === "PENDING" ? channelIntent.paymentId : existing?.id;
      const payment = pendingId
        ? await tx.payment.update({ where: { id: pendingId }, data: { ...paid, externalRef }, select: { id: true } })
        : await tx.payment.create({ data: { ...lookup, ...paid, orderId: order.id, currency: order.currency }, select: { id: true } });
      paymentId = payment.id;
      const holdReason = await procurementHold(tx, order.item!, now);
      await tx.procurement.create({ data: {
        orderId: order.id, paymentId, supplierOfferId: order.item!.supplierOfferId,
        status: holdReason || ("capture" in source && paymentSettlement(source.capture.channelAmounts) === null) ? "ON_HOLD" : "PENDING",
        holdReason: holdReason ?? ("capture" in source && paymentSettlement(source.capture.channelAmounts) === null ? "FUNDS_REVIEW" : null),
      } });
    } else if (!problem && !receipt && existing?.status === "PENDING" && (state === "FAILED" || state === "CLOSED")) {
      await tx.payment.update({ where: { id: existing.id }, data: { status: state } });
    }

    if (!receipt && state === "SUCCEEDED" && amountCents !== undefined && currencyCode && receivedAt) {
      await tx.paymentReceipt.create({ data: { ...lookup, merchantRef, amountCents, currencyCode, receivedAt, firstEventId: event.id, paymentId } });
    }
    if (order && state !== "UNKNOWN" && (!problem ||
      problem === "AMOUNT_MISMATCH" || problem === "CURRENCY_MISMATCH" || problem === "DUPLICATE_PAYMENT" || problem === "LATE_PAYMENT")) {
      await tx.paymentException.updateMany({ where: unknown, data: { resolvedAt: now } });
    }
    if (problem) await tx.paymentException.create({ data: { eventId: event.id, orderId: order?.id, reason: problem } });
    if (channelIntent && state === "SUCCEEDED" && channelIntent.status !== "CAPTURED") {
      const conflict = problem === "REFERENCE_CONFLICT";
      if (!conflict && !accepted && channelIntent.payment.status === "PENDING") {
        await tx.payment.update({ where: { id: channelIntent.paymentId }, data: { status: "CLOSED" } });
      }
      await tx.weChatPaymentIntent.update({ where: { orderId: channelIntent.orderId }, data: {
        status: conflict ? "REVIEW" : "CAPTURED", codeUrl: null, nextAttemptAt: null, leaseToken: null, leaseUntil: null,
      } });
    }
    if (source.provider === "manual") await tx.auditLog.create({ data: {
      actorId: source.reviewerId, action: "VERIFY_PAYMENT", entity: "payments", entityId: event.id,
      change: { outcome, ...(problem ? { reason: problem } : {}) },
    } });

    return { outcome, replayed: false };
  });
}

export async function settleWeChatCapture(capture: VerifiedWeChatCapture) {
  const intent = await db.weChatPaymentIntent.findUnique({
    where: { outTradeNo: capture.outTradeNo }, select: { orderId: true, order: { select: { number: true } } },
  });
  if (!intent) throw new HttpError(404, "微信支付订单不存在。");
  const observation: PaymentStatusObservation = {
    merchantRef: capture.merchantId, externalRef: capture.externalRef, eventKey: capture.eventKey,
    orderId: intent.orderId, orderNumber: intent.order.number, state: "SUCCEEDED",
    amountCents: capture.amountCents, currencyCode: capture.currencyCode, receivedAt: capture.receivedAt,
  };
  return settle(observation, { provider: capture.isolated ? "wechat_test" : "wechat", capture, digest: digest(JSON.stringify([observation, capture.channelAmounts])) });
}

export async function receiveMockNotification(rawBody: string, signature: string | null) {
  const observation = await new MockPaymentProvider().verifyNotification(rawBody, signature);
  return settle(observation, { provider: "mock", digest: digest(rawBody) });
}

export async function verifyMerchantStatement(reviewerId: string, input: ManualInput) {
  const parsed = manualInput.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "请提供正式账单或银行流水的核验内容。");
  const { evidenceRef, evidenceType, ...statement } = parsed.data;
  const payloadDigest = digest(JSON.stringify(parsed.data));
  return settle({ ...statement, eventKey: `ledger-${payloadDigest}` }, { provider: "manual", digest: payloadDigest, reviewerId, evidenceType, evidenceRef });
}

export async function simulateOrderPayment(buyerId: string, id: string) {
  assertMockEnabled();
  const externalRef = `mock-${id}`;
  const intent = await paymentTransaction(async (tx) => {
    if (!await lockOrder(tx, id, buyerId)) throw new HttpError(404, "订单不存在。");
    const buyer = await tx.user.findUnique({ where: { id: buyerId, status: "ACTIVE" }, select: { id: true } });
    if (!buyer) throw new HttpError(403, "当前账号不可操作订单。");
    const order = await tx.order.findUniqueOrThrow({ where: { id }, select: selection });
    const where = { provider_externalRef: { provider: "mock", externalRef } };
    let attempt = await tx.payment.findUnique({ where, select: { orderId: true, createdAt: true } });
    if (attempt && attempt.orderId !== id) throw new HttpError(409, "模拟流水发生冲突。");
    if (!attempt) {
      if (orderState(order, new Date()) !== "AWAITING_PAYMENT") throw new HttpError(409, "订单当前无法发起支付。");
      attempt = await tx.payment.create({
        data: { orderId: id, provider: "mock", externalRef, currency: order.currency },
        select: { orderId: true, createdAt: true },
      });
    }
    return { orderId: id, orderNumber: order.number, externalRef, amountCents: order.totalCents,
      currencyCode: order.currency, createdAt: attempt.createdAt };
  });

  const provider = new MockPaymentProvider();
  const prior = await provider.query(externalRef);
  if (prior.outcome) return { outcome: prior.outcome, replayed: true };
  if (prior.status !== "PENDING") throw new HttpError(409, "支付结果待查，请先核查原流水。");
  const notification = await provider.create(intent);
  return receiveMockNotification(notification.rawBody, notification.signature);
}
