import { randomBytes, randomUUID } from "node:crypto";
import type { Prisma, WeChatPaymentIntent } from "@prisma/client";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { cancelLockedOrder, cancellationSelect } from "@/server/orders/cancel";
import { assertActiveBuyer } from "@/server/orders/checkout";
import { lockOrder } from "@/server/orders/lock";
import { checkProcurementOffer } from "../fulfillment";
import { settleWeChatCapture } from "../settlement";
import { weChatCheckoutOpen, weChatConfig } from "./config";
import { WeChatPayProvider, type NativeQuery } from "./provider";

const leaseMs = 30_000;
const checkIntervalMs = 30_000;
const retryLimit = 8;
const missingGraceMs = 60_000;
const defaultProvider = weChatConfig ? new WeChatPayProvider(weChatConfig) : null;
const activeStatuses = ["PENDING", "READY", "REVIEW"] as const;

type Operation = { kind: "start" | "check"; buyerId: string } | { kind: "recover"; review?: boolean };
const orderSelect = {
  ...cancellationSelect,
  id: true, buyerId: true, totalCents: true, currency: true,
  buyer: { select: { isDemo: true, status: true } },
  item: { select: {
    skuId: true, supplierOfferId: true, unitPriceCents: true, estimatedCostCents: true, productName: true, skuName: true,
    sku: { select: { status: true, sourceSkuId: true, product: { select: { isPrivate: true, isDemo: true, status: true } } } },
  } },
  quoteVersion: { select: {
    status: true, expiresAt: true, privateSkuId: true, amountCents: true, quote: { select: { demand: { select: { buyerId: true } } } },
  } },
} satisfies Prisma.OrderSelect;

type Order = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;
type Tx = Prisma.TransactionClient;

async function saleDeadline(tx: Tx, order: Order, now: Date) {
  const item = order.item;
  if (order.status !== "OPEN" || order.expiresAt <= now || order.buyer.status !== "ACTIVE" || order.buyer.isDemo || order.paymentExceptions.length ||
      order.payments.some(({ status }) => status === "SUCCEEDED") || !item || item.sku.product.isDemo ||
      order.currency !== "CNY" || !Number.isInteger(order.totalCents) || order.totalCents <= 0 ||
      item.unitPriceCents !== order.totalCents) return null;
  const quote = order.quoteVersion;
  if (item.sku.product.isPrivate !== Boolean(quote)) return null;
  if (quote && (quote.status !== "ACCEPTED" || quote.expiresAt <= now || quote.amountCents !== order.totalCents ||
      quote.privateSkuId !== item.skuId || quote.quote.demand.buyerId !== order.buyerId ||
      !item.sku.sourceSkuId || item.sku.status !== "ACTIVE" || item.sku.product.status !== "ACTIVE")) return null;
  const supply = await checkProcurementOffer(tx, item, now, false);
  if ("reason" in supply) return null;
  const limit = Math.min(+order.expiresAt, +supply.offer.validUntil, quote ? +quote.expiresAt : Infinity);
  // WeChat accepts second precision. Round down so the channel cannot extend the local deadline.
  return new Date(Math.floor(limit / 1_000) * 1_000);
}

function sameMerchant(intent: WeChatPaymentIntent, provider: WeChatPayProvider) {
  return intent.isolated === Boolean(provider.config.isolated) && intent.merchantId === provider.config.merchantId && intent.appId === provider.config.appId;
}

export async function reconcileWeChatOrder(id: string, operation: Operation, provider = defaultProvider, allowNew = weChatCheckoutOpen) {
  if (!provider) {
    if (operation.kind === "start") throw new HttpError(503, "微信支付暂未开放。");
    return;
  }
  const lease = await db.$transaction(async (tx) => {
    const buyerId = "buyerId" in operation ? operation.buyerId : undefined;
    if (!await lockOrder(tx, id, buyerId)) throw new HttpError(404, "订单不存在。");
    if (buyerId) await assertActiveBuyer(tx, buyerId);
    const order = await tx.order.findUniqueOrThrow({ where: { id }, select: orderSelect });
    let intent = await tx.weChatPaymentIntent.findUnique({ where: { orderId: id } });
    const now = new Date();
    if (!intent) {
      if (operation.kind !== "start") return null;
      if (!allowNew) throw new HttpError(503, "微信支付暂未开放。");
      const deadline = await saleDeadline(tx, order, now);
      if (!deadline || +deadline - Date.now() < 60_000 || order.payments.some(({ status }) => status === "PENDING")) {
        throw new HttpError(409, "订单已无法发起微信支付，请确认供货或付款截止时间。");
      }
      const payment = await tx.payment.create({ data: { orderId: id, provider: provider.name } });
      intent = await tx.weChatPaymentIntent.create({ data: {
        orderId: id, paymentId: payment.id, outTradeNo: "AM" + randomBytes(15).toString("hex"),
        isolated: Boolean(provider.config.isolated), merchantId: provider.config.merchantId, appId: provider.config.appId, channelExpiresAt: deadline, nextAttemptAt: now,
      } });
    }
    if (intent.status === "CAPTURED" || intent.status === "CLOSED") return null;
    if (!sameMerchant(intent, provider)) throw new HttpError(503, "订单需要原微信商户核验。");
    if (intent.leaseUntil && intent.leaseUntil > now) return null;
    const explicitReview = operation.kind === "recover" && operation.review && intent.status === "REVIEW";
    if (operation.kind === "recover" && !explicitReview && (!intent.nextAttemptAt || intent.nextAttemptAt > now)) return null;
    if (operation.kind !== "recover" && intent.lastAttemptAt && +now - +intent.lastAttemptAt < 5_000) return null;
    if (intent.status === "REVIEW" && !explicitReview && !intent.nextAttemptAt) return null;
    const token = randomUUID();
    await tx.weChatPaymentIntent.update({ where: { orderId: id }, data: {
      lastAttemptAt: now, leaseToken: token, leaseUntil: new Date(+now + leaseMs),
      // A process killed before the HTTP call remains recoverable after its lease expires.
      nextAttemptAt: new Date(+now + leaseMs),
    } });
    return { intent, token };
  });
  if (!lease) return;
  const { intent, token } = lease;
  const tradeNo = intent.outTradeNo;

  async function underLease<T>(run: (tx: Tx, latest: WeChatPaymentIntent, order: Order, now: Date) => Promise<T>) {
    return db.$transaction(async (tx) => {
      if (!await lockOrder(tx, id)) return;
      const now = new Date();
      const latest = await tx.weChatPaymentIntent.findUniqueOrThrow({ where: { orderId: id } });
      if (latest.leaseToken !== token || !latest.leaseUntil || latest.leaseUntil <= now) return;
      const order = await tx.order.findUniqueOrThrow({ where: { id }, select: orderSelect });
      return run(tx, latest, order, now);
    });
  }

  async function retry() {
    await underLease(async (tx, latest, _order, now) => {
      const failures = latest.failures + 1;
      const exhausted = failures >= retryLimit;
      await tx.weChatPaymentIntent.update({ where: { orderId: id }, data: {
        failures, status: exhausted ? "REVIEW" : "PENDING", leaseToken: null, leaseUntil: null,
        nextAttemptAt: exhausted ? (latest.channelExpiresAt > now && !latest.cancelRequestedAt ? latest.channelExpiresAt : null)
          : new Date(+now + Math.min(300_000, 5_000 * 2 ** (failures - 1))),
      } });
    });
  }

  async function closeLocal() {
    await underLease(async (tx, latest, order, now) => {
      await tx.payment.updateMany({ where: { id: latest.paymentId, status: "PENDING" }, data: { status: "CLOSED" } });
      await tx.weChatPaymentIntent.update({ where: { orderId: id }, data: {
        status: "CLOSED", codeUrl: null, leaseToken: null, leaseUntil: null, nextAttemptAt: null,
      } });
      if (latest.cancelRequestedAt || order.expiresAt <= now) {
        await cancelLockedOrder(tx, id, latest.cancelRequestedAt ? order.buyerId : null, now);
      }
    });
  }

  async function handleTerminal(query: NativeQuery) {
    if (query.state === "SUCCESS" || query.state === "REFUND") {
      await settleWeChatCapture(query.capture);
      return true;
    }
    if (query.state === "CLOSED" || query.state === "REVOKED") {
      await closeLocal();
      return true;
    }
    return false;
  }

  try {
    // An unattempted, leased intent has never reached the gateway. Every retry queries the original number.
    const firstAttempt = intent.createAttempts === 0 && !intent.cancelRequestedAt && !intent.closeRequestedAt && intent.channelExpiresAt > new Date();
    const query = firstAttempt ? null : await provider.query(tradeNo);
    if (query && await handleTerminal(query)) return;
    const plan = await underLease(async (tx, latest, order, now) => {
      const deadline = await saleDeadline(tx, order, now);
      if (latest.cancelRequestedAt || latest.closeRequestedAt || latest.channelExpiresAt <= now || !deadline || deadline < latest.channelExpiresAt) {
        if (!latest.closeRequestedAt || latest.codeUrl) await tx.weChatPaymentIntent.update({ where: { orderId: id }, data: {
          codeUrl: null, closeRequestedAt: latest.closeRequestedAt ?? now,
        } });
        return { close: true, missingSafe: latest.createAttempts === 0 || +now >= +latest.channelExpiresAt + missingGraceMs } as const;
      }
      if (query && query.state !== "NOT_FOUND" && query.state !== "NOTPAY") return;
      if (query?.state === "NOTPAY" && latest.codeUrl) {
        await tx.weChatPaymentIntent.update({ where: { orderId: id }, data: {
          status: "READY", failures: 0, leaseToken: null, leaseUntil: null,
          nextAttemptAt: new Date(Math.min(+latest.channelExpiresAt, +now + checkIntervalMs)),
        } });
        return;
      }
      if (!allowNew || latest.createAttempts >= 3 || !order.item || +latest.channelExpiresAt - Date.now() < 60_000) return;
      await tx.weChatPaymentIntent.update({ where: { orderId: id }, data: {
        status: "PENDING", codeUrl: null, createAttempts: { increment: 1 },
      } });
      return { close: false, description: Array.from(`${order.item.productName} · ${order.item.skuName}`).slice(0, 127).join(""), amountCents: order.totalCents } as const;
    });

    if (plan?.close) {
      const observed = query ?? await provider.query(tradeNo);
      if (!query && await handleTerminal(observed)) return;
      if (observed.state === "NOT_FOUND" && plan.missingSafe) {
        await closeLocal();
        return;
      }
      if (observed.state === "NOTPAY") {
        try { await provider.close(tradeNo); } catch { /* Query the original trade even when close is inconclusive. */ }
        if (await handleTerminal(await provider.query(tradeNo))) return;
      }
    } else if (plan) {
      const created = await provider.create({
        externalRef: tradeNo, description: plan.description, amountCents: plan.amountCents, expiresAt: intent.channelExpiresAt,
      });
      await underLease(async (tx, latest, _order, now) => {
        const visible = !latest.cancelRequestedAt && !latest.closeRequestedAt && latest.channelExpiresAt > now;
        await tx.weChatPaymentIntent.update({ where: { orderId: id }, data: {
          status: visible ? "READY" : "PENDING", failures: 0, codeUrl: visible ? created.codeUrl : null,
          leaseToken: null, leaseUntil: null,
          nextAttemptAt: visible ? new Date(Math.min(+latest.channelExpiresAt, +now + checkIntervalMs)) : now,
        } });
      });
      return;
    }
  } catch (error) {
    // Database failures still leave the committed intent and lease available for recovery.
    await retry();
    if (!(error instanceof HttpError)) throw error;
    return;
  }
  await retry();
}

export async function recoverWeChatPayments(review = false, provider = defaultProvider) {
  if (!provider) throw new HttpError(503, "微信支付商户配置不完整，查询和关单未运行。");
  const now = new Date();
  const rows = await db.weChatPaymentIntent.findMany({
    where: {
      isolated: Boolean(provider.config.isolated), merchantId: provider.config.merchantId, appId: provider.config.appId, status: review ? "REVIEW" : { in: [...activeStatuses] },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
      nextAttemptAt: review ? null : { lte: now },
    },
    select: { orderId: true }, orderBy: [{ nextAttemptAt: "asc" }, { lastAttemptAt: "asc" }, { orderId: "asc" }], take: 12,
  });
  for (const row of rows) await reconcileWeChatOrder(row.orderId, { kind: "recover", review }, provider);
  return rows.length;
}

export async function readWeChatCheckout(id: string, buyerId: string) {
  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id, buyerId }, select: orderSelect });
    const intent = order && await tx.weChatPaymentIntent.findUnique({ where: { orderId: id } });
    if (!order || !intent) return null;
    const now = new Date();
    const deadline = weChatCheckoutOpen && defaultProvider && sameMerchant(intent, defaultProvider) &&
      intent.status === "READY" && intent.codeUrl && !intent.cancelRequestedAt && !intent.closeRequestedAt
      ? await saleDeadline(tx, order, now) : null;
    return {
      status: intent.status, cancelling: Boolean(intent.cancelRequestedAt || intent.closeRequestedAt), expiresAt: intent.channelExpiresAt,
      codeUrl: deadline && deadline >= intent.channelExpiresAt && intent.channelExpiresAt > now ? intent.codeUrl : null,
    };
  });
}
