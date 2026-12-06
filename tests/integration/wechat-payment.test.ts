import { randomInt, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { updateProcurement } from "@/server/fulfillment/procurement";
import { requestRefundReview } from "@/server/aftercare/support";
import { findOwnedOrder } from "@/server/orders/read";
import { cancelOrder } from "@/server/orders/write";
import { settleWeChatCapture } from "@/server/payments/settlement";
import { parseWeChatConfig } from "@/server/payments/wechat/config";
import { reconcileWeChatOrder, recoverWeChatPayments } from "@/server/payments/wechat/lifecycle";
import { WeChatPayProvider } from "@/server/payments/wechat/provider";
import { acceptQuote, createQuoteDraft, publishQuote } from "@/server/demands/quotes";
import { createDemand, changeDemand } from "@/server/demands/write";
import { ownedQuote } from "@/server/demands/read";
import { quoteDraft, quoteSupply, quoteUser } from "./quote-fixture";
import { financeMovements } from "@/server/reporting/finance";
import { weChatFixtureEnv, weChatGateway } from "../fixtures/wechat-gateway";
import { paymentFixture } from "./payment-fixture";

const configEnv = weChatFixtureEnv();
const setupGateway = () => {
  const settings = { ...configEnv, WECHAT_PAY_MCHID: String(randomInt(1_900_000_000, 2_000_000_000)) };
  const gateway = weChatGateway(settings, () => Date.now());
  const provider = new WeChatPayProvider(parseWeChatConfig({ ...process.env, ...settings })!, gateway.transport, () => Date.now());
  return { gateway, provider };
};
const getIntent = (orderId: string) => db.weChatPaymentIntent.findUniqueOrThrow({ where: { orderId } });
const start = (orderId: string, buyerId: string, provider: WeChatPayProvider) =>
  reconcileWeChatOrder(orderId, { kind: "start", buyerId }, provider, true);
const book = async (provider: WeChatPayProvider, { raw, headers }: { raw: string; headers: Headers }) =>
  settleWeChatCapture(await provider.verifyNotification(raw, headers));
const moveClock = (to: number) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(to);
};

afterEach(() => vi.useRealTimers());

describe("WeChat Native transactions on isolated PostgreSQL", () => {
  it("persists one channel intent before I/O and deduplicates query and signed notification races", async () => {
    const { buyer, order, offer } = await paymentFixture();
    const { provider, gateway } = setupGateway();
    await expect(start(order.id, "missing-other-buyer", provider)).rejects.toMatchObject({ status: 404 });
    await expect(reconcileWeChatOrder(order.id, { kind: "start", buyerId: buyer.id }, provider, false)).rejects.toMatchObject({ status: 503 });
    expect(gateway.requests).toHaveLength(0);

    await Promise.all(Array.from({ length: 8 }, () => start(order.id, buyer.id, provider)));
    const intent = await getIntent(order.id);
    expect(intent.status).toBe("READY");
    expect(intent.outTradeNo).toMatch(/^AM[a-f0-9]{30}$/);
    expect(gateway.requests.filter(({ method }) => method === "POST")).toHaveLength(1);
    expect(gateway.rows.get(intent.outTradeNo)?.trade.amount).toEqual({ total: order.totalCents, currency: "CNY" });
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(0);

    gateway.capture(intent.outTradeNo);
    const notification = gateway.notification(intent.outTradeNo);
    moveClock(Date.now() + 6_000);
    const observed = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const racingProvider = new WeChatPayProvider(provider.config, async (input, init) => {
      const response = await gateway.transport(input, init);
      observed.resolve();
      await release.promise;
      return response;
    }, () => Date.now());
    const query = reconcileWeChatOrder(order.id, { kind: "check", buyerId: buyer.id }, racingProvider);
    await Promise.race([observed.promise, query]);
    try {
      await Promise.all(Array.from({ length: 10 }, () => book(provider, notification)));
    } finally { release.resolve(); }
    await query;
    expect(await db.paymentEvent.count({ where: { orderId: order.id, provider: "wechat_test" } })).toBe(2);
    vi.useRealTimers();
    expect(await db.payment.count({ where: { orderId: order.id, status: "SUCCEEDED" } })).toBe(1);
    expect(await db.paymentReceipt.count({ where: { payment: { orderId: order.id } } })).toBe(1);
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(1);
    expect(await findOwnedOrder("not-the-buyer", order.id)).toBeNull();
    const movement = await financeMovements("FINANCE", { basis: "cash", period: "today", scope: "DEMO" }, false, new Date(Date.now() + 20_000));
    expect(movement.rows).toEqual(expect.arrayContaining([expect.objectContaining({ number: order.number, cents: order.totalCents })]));
    const procurement = await db.procurement.findUniqueOrThrow({ where: { orderId: order.id } });
    const { id: opsId } = await db.user.create({ data: { name: "验收运营", email: `ops-${randomUUID()}@example.test`, role: "OPS" } });
    await updateProcurement(opsId, order.id, { action: "claim", offerId: offer.id, requestId: randomUUID() });
    expect(procurement.status).toBe("PENDING");
    await requestRefundReview(buyer.id, order.id, { reason: "OTHER" });
    const refund = await db.refund.findFirstOrThrow({ where: { orderId: order.id } });
    expect(refund.status).toBe("REQUESTED");
    const second = gateway.notification(intent.outTradeNo, { transaction_id: "999" + randomInt(1_000_000, 9_999_999) });
    await expect(book(provider, second)).resolves.toMatchObject({ outcome: "EXCEPTION" });
    expect(await db.paymentException.count({ where: { orderId: order.id, reason: "DUPLICATE_PAYMENT" } })).toBe(1);
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(1);
  });

  it("recovers an unknown create after a signed query using the same trade, amount and expiry", async () => {
    const { order, buyer } = await paymentFixture();
    const { provider, gateway } = setupGateway();
    gateway.faults.create = "timeout-after";
    await start(order.id, buyer.id, provider);
    const intent = await getIntent(order.id);
    expect(intent).toMatchObject({ status: "PENDING", createAttempts: 1, codeUrl: null });
    expect(gateway.rows.size).toBe(1);
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(0);

    gateway.faults.query = "timeout";
    moveClock(Date.now() + 7_000);
    await reconcileWeChatOrder(order.id, { kind: "check", buyerId: buyer.id }, provider, true);
    expect((await getIntent(order.id)).createAttempts).toBe(1);
    delete gateway.faults.query;
    delete gateway.faults.create;
    vi.setSystemTime(Date.now() + 20_000);
    const before = gateway.requests.length;
    await reconcileWeChatOrder(order.id, { kind: "recover" }, provider, true);
    expect(gateway.requests.slice(before).map(({ method, number }) => [method, number])).toEqual([
      ["GET", intent.outTradeNo], ["POST", intent.outTradeNo],
    ]);
    expect(await getIntent(order.id)).toMatchObject({ status: "READY", codeUrl: gateway.url, createAttempts: 2 });
    expect(gateway.rows.size).toBe(1);
  });

  it("keeps amount, currency and late captures as independently reviewable receipts", async () => {
    const { provider, gateway } = setupGateway();
    for (const kind of ["amount", "currency", "late"] as const) {
      const { order, buyer } = await paymentFixture();
      await start(order.id, buyer.id, provider);
      const intent = await getIntent(order.id);
      const occurrence = kind === "late" ? intent.channelExpiresAt.toISOString() : new Date().toISOString();
      gateway.capture(intent.outTradeNo, occurrence);
      if (kind === "late") moveClock(+intent.channelExpiresAt + 25_000);
      const raw = gateway.notification(intent.outTradeNo, kind === "amount" ? { amount: { total: 100, currency: "CNY" } }
        : kind === "currency" ? { amount: { total: order.totalCents, currency: "USD" } } : {});
      await expect(book(provider, raw)).resolves.toMatchObject({ outcome: "EXCEPTION" });
      const reason = ({ amount: "AMOUNT_MISMATCH", currency: "CURRENCY_MISMATCH", late: "LATE_PAYMENT" } as const)[kind];
      expect(await db.paymentException.count({ where: { orderId: order.id, reason } })).toBe(1);
      expect(await db.paymentReceipt.count({ where: { externalRef: raw.activity.transaction_id, paymentId: null } })).toBe(1);
      expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(0);
      vi.useRealTimers();
    }
  });

  it("reuses the accepted private quote snapshot and applies current supply rules before the first gateway call", async () => {
    const { provider, gateway } = setupGateway();
    const [buyer, ops, supply] = await Promise.all([quoteUser("CUSTOMER"), quoteUser("OPS"), quoteSupply(false)]);
    const { id } = await createDemand(buyer.id, { source: "INQUIRY", inquirySkuId: supply.sku.id, requestId: randomUUID(),
      description: "团队需要隔离的知识库实施方案", scenario: "automation", confirmed: true });
    await changeDemand(ops.id, id, { action: "claim" }, true);
    await changeDemand(ops.id, id, { action: "match", offerId: supply.offer.id }, true);
    const draft = await createQuoteDraft(ops.id, id, quoteDraft());
    await publishQuote(ops.id, draft.id);
    const quote = await ownedQuote(buyer.id, draft.id);
    const input = { accepted: true as const, confirmation: quote!.confirmation! };
    const [a, b] = await Promise.all([acceptQuote(buyer.id, draft.id, input), acceptQuote(buyer.id, draft.id, input)]);
    expect(a.id).toBe(b.id);
    expect(await db.procurement.count({ where: { orderId: a.id } })).toBe(0);
    await db.supplierOffer.update({ where: { id: supply.offer.id }, data: { authorization: "REJECTED" } });
    await expect(start(a.id, buyer.id, provider)).rejects.toMatchObject({ status: 409 });
    expect(gateway.requests).toHaveLength(0);
    await db.supplierOffer.update({ where: { id: supply.offer.id }, data: { authorization: "VERIFIED" } });
    await start(a.id, buyer.id, provider);
    const intent = await getIntent(a.id);
    expect(intent.status).toBe("READY");
    expect(intent.channelExpiresAt.getTime()).toBeLessThanOrEqual(+quote!.expiresAt);
    expect(gateway.rows.get(intent.outTradeNo)?.trade.amount.total).toBe(20_000);
    gateway.capture(intent.outTradeNo);
    await book(provider, gateway.notification(intent.outTradeNo));
    expect(await db.procurement.count({ where: { orderId: a.id } })).toBe(1);
  });

  it("does not start payments when the original authorization or supply is lost", async () => {
    const { provider, gateway } = setupGateway();
    for (const change of [{ authorization: "REJECTED" as const }, { costCents: 11_999 }]) {
      const { order, buyer, offer } = await paymentFixture();
      await db.supplierOffer.update({ where: { id: offer.id }, data: change });
      await expect(start(order.id, buyer.id, provider)).rejects.toMatchObject({ status: 409 });
      expect(await db.weChatPaymentIntent.count({ where: { orderId: order.id } })).toBe(0);
    }
    expect(gateway.requests).toHaveLength(0);
  });

  it("preserves a timely capture under an expiring close race and holds procurement when supply changed", async () => {
    const { order, buyer, offer } = await paymentFixture();
    const { provider, gateway } = setupGateway();
    await start(order.id, buyer.id, provider);
    const intent = await getIntent(order.id);
    await db.supplierOffer.update({ where: { id: offer.id }, data: { costCents: 5000 } });
    // At the cutoff the gateway has already begun confirming a timely transaction.
    moveClock(+intent.channelExpiresAt + 10_000);
    const transport: typeof fetch = async (input, init) => {
      if (String(input).endsWith("/close")) gateway.capture(intent.outTradeNo, new Date(+intent.channelExpiresAt - 2000).toISOString());
      return gateway.transport(input, init);
    };
    const concurrent = new WeChatPayProvider(provider.config, transport, () => Date.now());
    await Promise.all([cancelOrder(buyer.id, order.id), recoverWeChatPayments(false, concurrent)]);
    expect(gateway.requests.some(({ path }) => path.endsWith("/close"))).toBe(true);
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "OPEN" });
    expect(await db.procurement.findUnique({ where: { orderId: order.id } })).toMatchObject({ status: "ON_HOLD", holdReason: "OFFER_UNAVAILABLE" });
  });

  it("keeps a durable close intent after a timeout even when sale eligibility returns", async () => {
    const { order, buyer, offer } = await paymentFixture();
    const { provider, gateway } = setupGateway();
    await start(order.id, buyer.id, provider);
    await db.supplierOffer.update({ where: { id: offer.id }, data: { authorization: "REJECTED" } });
    gateway.faults.close = "timeout-before";
    moveClock(Date.now() + 8_000);
    await reconcileWeChatOrder(order.id, { kind: "check", buyerId: buyer.id }, provider, true);
    expect(await getIntent(order.id)).toMatchObject({ status: "PENDING", codeUrl: null, closeRequestedAt: expect.any(Date) });

    await db.supplierOffer.update({ where: { id: offer.id }, data: { authorization: "VERIFIED" } });
    delete gateway.faults.close;
    vi.setSystemTime(Date.now() + 20_000);
    await recoverWeChatPayments(false, provider);
    expect((await getIntent(order.id)).status).toBe("CLOSED");
    expect(gateway.requests.filter(({ path }) => path.endsWith("/native"))).toHaveLength(1);
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(0);
  });

  it("requires signed terminal query evidence even when close timed out and recovers a stale worker lease", async () => {
    const { order, buyer } = await paymentFixture();
    const { provider, gateway } = setupGateway();
    await start(order.id, buyer.id, provider);
    const intent = await getIntent(order.id);
    await cancelOrder(buyer.id, order.id);
    // Mimic the durable lease left by an interrupted recovery worker.
    await db.weChatPaymentIntent.update({ where: { orderId: order.id }, data: {
      leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + 30_000), nextAttemptAt: new Date(),
    } });
    await recoverWeChatPayments(false, provider);
    expect(gateway.requests.filter(({ path }) => path.endsWith("/close"))).toHaveLength(0);
    moveClock(Date.now() + 31_000);
    gateway.faults.close = "timeout-after";
    await recoverWeChatPayments(false, provider);
    expect(gateway.requests.filter(({ path }) => path.endsWith("/close"))).toHaveLength(1);
    expect((await getIntent(order.id)).status).toBe("CLOSED");
    expect(await db.order.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "CANCELLED" });
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(0);
    const late = gateway.notification(intent.outTradeNo, { trade_state: "SUCCESS", success_time: new Date().toISOString() });
    await expect(book(provider, late)).resolves.toMatchObject({ outcome: "EXCEPTION" });
    expect(await db.paymentException.count({ where: { orderId: order.id, reason: "LATE_PAYMENT" } })).toBe(1);
  });
});
