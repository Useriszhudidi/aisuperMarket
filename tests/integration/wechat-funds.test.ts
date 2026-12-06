import { randomInt, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { businessDate } from "@/lib/reporting/period";
import { decideRefund, executeRefund, queryMockRefund, recordWeChatRefund, runWeChatRefund } from "@/server/aftercare/refunds";
import { requestRefundReview } from "@/server/aftercare/support";
import { updateProcurement } from "@/server/fulfillment/procurement";
import { confirmPurchaseFunding } from "@/server/fulfillment/funding";
import { settleWeChatCapture } from "@/server/payments/settlement";
import { parseWeChatConfig } from "@/server/payments/wechat/config";
import { reconcileWeChatOrder } from "@/server/payments/wechat/lifecycle";
import { WeChatPayProvider } from "@/server/payments/wechat/provider";
import { billDashboard, importWeChatBill, reviewBillDifference } from "@/server/payments/wechat/reconciliation";
import { financeMovements, financeReport } from "@/server/reporting/finance";
import { weChatFixtureEnv, weChatGateway } from "../fixtures/wechat-gateway";
import { paymentFixture } from "./payment-fixture";
import { quoteUser } from "./quote-fixture";

const settings = weChatFixtureEnv();
const matchingDate = new Date("2027-01-31T15:58:00.000Z");
const nextDate = new Date("2027-01-31T16:05:00.000Z");
const realClock = Date.now;
function advance(to: number) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(to);
}
afterEach(() => vi.useRealTimers());

function gatewayFixture() {
  const keys = { ...settings, WECHAT_PAY_MCHID: String(randomInt(1_900_000_000, 2_000_000_000)) };
  const gateway = weChatGateway(keys, () => Date.now());
  const provider = new WeChatPayProvider(parseWeChatConfig({ ...process.env, ...keys })!, gateway.transport, () => Date.now());
  return { gateway, provider };
}

async function paid(discounted = false) {
  const { gateway, provider } = gatewayFixture();
  const fixture = await paymentFixture();
  const { buyer, order } = fixture;
  await reconcileWeChatOrder(order.id, { kind: "start", buyerId: buyer.id }, provider, true);
  const intent = await db.weChatPaymentIntent.findUniqueOrThrow({ where: { orderId: order.id } });
  gateway.capture(intent.outTradeNo);
  if (discounted) gateway.faults.payerTotal = 10_000;
  const signed = gateway.notification(intent.outTradeNo);
  await settleWeChatCapture(await provider.verifyNotification(signed.raw, signed.headers));
  return { ...fixture, provider, gateway, intent, signed };
}

async function requested(fixture: Awaited<ReturnType<typeof paid>>) {
  const finance = await quoteUser("FINANCE");
  await requestRefundReview(fixture.buyer.id, fixture.order.id, { reason: "QUALITY" });
  const refund = await db.refund.findFirstOrThrow({ where: { orderId: fixture.order.id } });
  await decideRefund(finance.id, refund.id, { action: "approve", note: "已核对隔离审批" });
  return { finance, refund, key: randomUUID() };
}

it("persists one approved intent, separates acceptance and captured refund, verifies replay and queries after closing payment", async () => {
  const fixture = await paid();
  const { provider, gateway, order } = fixture;
  const { finance, refund, key } = await requested(fixture);
  const actor = await quoteUser("OPS");
  await expect(executeRefund(actor.id, refund.id, key, provider, true)).rejects.toMatchObject({ status: 403 });
  await expect(executeRefund(finance.id, refund.id, key, provider, false)).rejects.toMatchObject({ status: 409 });
  await Promise.all(Array.from({ length: 5 }, () => executeRefund(finance.id, refund.id, key, provider, true)));
  expect(await db.refundAttempt.findUnique({ where: { requestKey: key } })).toMatchObject({
    status: "PENDING", provider: "wechat_test", channelAmountCents: order.totalCents, sends: 1,
  });
  expect(await db.refundTransfer.count({ where: { refundId: refund.id } })).toBe(0);
  expect(gateway.requests.filter((request) => request.path === "/v3/refund/domestic/refunds")).toHaveLength(1);
  await expect(updateProcurement(actor.id, order.id, { action: "claim", offerId: fixture.offer.id, requestId: randomUUID() })).rejects.toMatchObject({ status: 409 });

  await db.refundAttempt.update({ where: { requestKey: key }, data: { failures: 7, lastCheckedAt: null } });
  await queryMockRefund(finance.id, refund.id, provider);
  expect(await db.refundAttempt.findUnique({ where: { requestKey: key } })).toMatchObject({ status: "UNKNOWN", nextAttemptAt: null });
  advance(Date.now() + 6_000);
  gateway.refundState(key, "SUCCESS");
  const notice = gateway.refundNotification(key);
  await expect(provider.verifyRefundNotification(notice.raw + " ", notice.headers)).rejects.toMatchObject({ status: 401 });
  const observation = await provider.verifyRefundNotification(notice.raw, notice.headers);
  await Promise.all([queryMockRefund(finance.id, refund.id, provider),
    ...Array.from({ length: 8 }, () => recordWeChatRefund(observation))]);
  expect(await db.refund.findUnique({ where: { id: refund.id } })).toMatchObject({ status: "SUCCEEDED", simulated: true });
  expect(await db.refundTransfer.count({ where: { refundId: refund.id, credited: true, simulated: true } })).toBe(1);
  const demoRows = await financeMovements("FINANCE", { scope: "DEMO", kind: "FEE_RECOVERY" }, false, new Date(Date.now() + 10_000));
  expect(demoRows.rows.find((r) => r.orderId === order.id)).toMatchObject({ cents: 12 });
  const liveRows = await financeMovements("FINANCE", { scope: "LIVE" });
  expect(liveRows.rows.some((r) => r.orderId === order.id)).toBe(false);

  gateway.refundState(key, "CLOSED");
  const outdated = gateway.refundNotification(key);
  await recordWeChatRefund(await provider.verifyRefundNotification(outdated.raw, outdated.headers));
  expect(await db.refund.findUnique({ where: { id: refund.id } })).toMatchObject({ status: "SUCCEEDED" });
});

it("keeps timeout, closed and abnormal frozen and queries the original refund before retry", async () => {
  for (const state of ["CLOSED", "ABNORMAL"] as const) {
    vi.useRealTimers();
    const fixture = await paid();
    const { provider, gateway, order } = fixture;
    const { finance, refund, key } = await requested(fixture);
    gateway.faults.refund = "timeout-after";
    await executeRefund(finance.id, refund.id, key, provider, true);
    expect(await db.refundAttempt.findUnique({ where: { requestKey: key } })).toMatchObject({ status: "UNKNOWN", sends: 1 });
    gateway.refundState(key, state);
    advance(Date.now() + 7_000);
    await runWeChatRefund(key, order.id, provider, false);
    expect(await db.refund.findUnique({ where: { id: refund.id } })).toMatchObject({ status: "PROCESSING" });
    expect(await db.refundEvent.count({ where: { refundId: refund.id, issue: `WECHAT_${state}` } })).toBe(1);
    expect(gateway.requests.filter((r) => r.method === "POST" && r.number === key)).toHaveLength(1);
  }
});

it("retains signed incorrect refund amounts and original payment mismatches without approving them", async () => {
  for (const error of ["amount", "original"] as const) {
    vi.useRealTimers();
    const fixture = await paid();
    const { provider, gateway } = fixture;
    const { finance, refund, key } = await requested(fixture);
    await executeRefund(finance.id, refund.id, key, provider, true);
    gateway.refundState(key, "SUCCESS");
    const row = gateway.refunds.get(key)!;
    const notice = gateway.refundNotification(key, error === "amount" ?
      { amount: { ...row.request.amount, refund: row.request.amount.refund - 1 } } : { transaction_id: "12345678" });
    await recordWeChatRefund(await provider.verifyRefundNotification(notice.raw, notice.headers));
    expect(await db.refund.findUnique({ where: { id: refund.id } })).toMatchObject({ status: "PROCESSING" });
    expect(await db.refundTransfer.count({ where: { refundId: refund.id, credited: false } })).toBe(1);
    expect(await db.refundTransfer.count({ where: { refundId: refund.id, credited: true } })).toBe(0);
  }
});

it("keeps discounted capture visible while separating unknown settlement and isolated funds", async () => {
  const { order, offer } = await paid(true);
  expect(await db.payment.findFirst({ where: { orderId: order.id } })).toMatchObject({ provider: "wechat_test", status: "SUCCEEDED" });
  expect(await db.procurement.findUnique({ where: { orderId: order.id } })).toMatchObject({ status: "ON_HOLD", holdReason: "FUNDS_REVIEW" });
  const report = await financeReport("FINANCE", { scope: "DEMO", period: "today" }, new Date(realClock() + 30_000));
  expect(report.eligibility.unknownSettlement).toBeGreaterThan(0);
  const ops = await quoteUser("OPS");
  await expect(updateProcurement(ops.id, order.id, { action: "claim", requestId: randomUUID(), offerId: offer.id }))
    .resolves.toMatchObject({ status: "ON_HOLD" });
});

async function manualFact() {
  const fixture = await paymentFixture();
  // This database-only receipt exercises formal invariants. A demo buyer keeps it out of production report scope.
  await db.user.update({ where: { id: fixture.buyer.id }, data: { isDemo: true } });
  const { order, offer } = fixture;
  const ref = randomUUID();
  await db.$transaction(async (tx) => {
    const receivedAt = new Date();
    const payment = await tx.payment.create({ data: { provider: "manual", orderId: order.id, externalRef: ref,
      status: "SUCCEEDED", receivedCents: order.totalCents, verifiedAt: receivedAt } });
    const event = await tx.paymentEvent.create({ data: { provider: "manual", merchantRef: "ISOLATED-MANUAL", externalRef: ref, eventKey: ref,
      orderId: order.id, claimedOrderId: order.id, orderNumber: order.number, state: "SUCCEEDED", outcome: "VERIFIED",
      amountCents: order.totalCents, currencyCode: "CNY", receivedAt, payloadDigest: "a".repeat(64) } });
    await tx.paymentReceipt.create({ data: { provider: "manual", merchantRef: "ISOLATED-MANUAL", externalRef: ref,
      paymentId: payment.id, firstEventId: event.id, amountCents: order.totalCents, currencyCode: "CNY", receivedAt } });
    await tx.procurement.create({ data: { orderId: order.id, paymentId: payment.id, supplierOfferId: offer.id } });
  });
  return fixture;
}
it("reserves bank-verified funds under concurrent claims, retains unknown holds and converts actual spending", async () => {
  const [a, b, ops, finance] = await Promise.all([manualFact(), manualFact(), quoteUser("OPS"), quoteUser("FINANCE")]);
  const claim = (fixture: typeof a) => updateProcurement(ops.id, fixture.order.id, { action: "claim", offerId: fixture.offer.id, requestId: randomUUID() });
  await expect(claim(a)).resolves.toMatchObject({ status: "ON_HOLD" });
  const input = { bankReference: randomUUID(), settlementRef: randomUUID(), settledCents: 10_000,
    confirmedCents: 8_000, refundReserveCents: 3_000, expiresAt: new Date(Date.now() + 120_000).toISOString(), attested: true as const };
  await expect(confirmPurchaseFunding(ops.id, a.order.id, input)).rejects.toMatchObject({ status: 403 });
  const confirmations = await Promise.allSettled([a, b].map((f) => confirmPurchaseFunding(finance.id, f.order.id, input)));
  expect(confirmations.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const winner = (await db.procurementFunding.findUniqueOrThrow({ where: { bankReference: input.bankReference.toUpperCase() } })).orderId === a.order.id ? a : b;
  const claims = await Promise.allSettled([claim(winner), claim(winner)]);
  expect(claims.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const reserve = await db.procurementReservation.findFirstOrThrow({ where: { orderId: winner.order.id } });
  expect(reserve).toMatchObject({ amountCents: 4_000, status: "HELD", currency: "CNY" });

  await Promise.all([
    updateProcurement(ops.id, winner.order.id, { action: "unknown", attemptId: reserve.attemptId, reason: "外部购买结果待核验" }),
    requestRefundReview(winner.buyer.id, winner.order.id, { reason: "OTHER" }),
  ]);
  expect(await db.procurementReservation.findUnique({ where: { attemptId: reserve.attemptId } })).toMatchObject({ status: "HELD" });
  await expect(claim(winner)).rejects.toMatchObject({ status: 409 });
  const occurrence = new Date();
  await updateProcurement(ops.id, winner.order.id, { action: "confirm", attemptId: reserve.attemptId,
    externalOrderRef: randomUUID(), actualCostCents: 4500, evidenceRef: "ACTUAL-QA", eta: new Date(+occurrence + 3600000).toISOString(),
    occurredAt: occurrence.toISOString(), attested: true });
  expect(await db.procurementReservation.findUnique({ where: { attemptId: reserve.attemptId } })).toMatchObject({ status: "SPENT", spentCents: 4500 });
  expect(await db.procurementSpend.findFirst({ where: { attemptId: reserve.attemptId } })).toMatchObject({ amountCents: 4500, exception: true });
});

function tradeCsv(rows: string[][]) {
  const headers = "交易时间,商户号,微信订单号,商户订单号,交易状态,货币种类,订单金额,应结订单金额,代金券金额,微信退款单号,商户退款单号,退款状态,申请退款金额,退款金额,手续费,用户标识";
  return [headers, ...rows.map((row) => row.map((field) => "`" + field).join(",")), "总交易单数", "`" + rows.length].join("\n");
}
it("imports signed and hash-verified bill versions, detects differences and respects Beijing cutoff across months", async () => {
  advance(+matchingDate);
  const fixture = await paid();
  const { provider, gateway, order, signed, intent } = fixture;
  const merchant = provider.config.merchantId;
  const date = businessDate(matchingDate);
  const finalTime = new Date("2027-02-02T05:00:00Z");
  const row = ["2027-01-31 23:58:00", merchant, signed.activity.transaction_id, intent.outTradeNo, "SUCCESS", "CNY",
    "121.00","120.00","0.00","0","0","","0.00","0.00","0.08","private-openid-never-store"];
  gateway.bills.set(date + ":TRADE", tradeCsv([row, row, [...row.slice(0, 2), "123456789", ...row.slice(3)]]));
  advance(+nextDate);
  await expect(importWeChatBill(date, "TRADE", provider)).rejects.toMatchObject({ status: 409 });
  gateway.faults.bill = "tamper";
  await expect(importWeChatBill(date, "TRADE", provider, finalTime)).rejects.toMatchObject({ status: 503 });
  expect(await db.weChatBill.count({ where: { merchantRef: merchant } })).toBe(0);
  for (const failure of ["bad-host", "no-permission", "redirect"] as const) {
    gateway.faults.bill = failure;
    await expect(importWeChatBill(date, "TRADE", provider, finalTime)).rejects.toMatchObject({ status: 503 });
  }
  delete gateway.faults.bill;
  const first = await importWeChatBill(date, "TRADE", provider, finalTime);
  const copy = await importWeChatBill(date, "TRADE", provider, finalTime);
  expect(copy).toMatchObject({ id: first.id, repeated: true });
  const issues = await db.weChatBillDifference.findMany({ where: { billId: first.id }, select: { code: true } });
  expect(issues.map((x) => x.code)).toEqual(expect.arrayContaining(["AMOUNT", "DUPLICATE", "FEE", "CHANNEL_ONLY"]));
  const finance = await quoteUser("FINANCE");
  const diff = await db.weChatBillDifference.findFirstOrThrow({ where: { billId: first.id } });
  await reviewBillDifference(finance.id, diff.id, { note: "仅登记已核对渠道差异" });
  expect((await billDashboard("FINANCE", { date, scope: "LIVE" })).bills).toHaveLength(0);
  expect((await billDashboard("FINANCE", { date, scope: "DEMO" })).bills).toEqual(expect.arrayContaining([expect.objectContaining({ id: first.id })]));

  gateway.bills.set(date + ":TRADE", tradeCsv([]));
  const updated = await importWeChatBill(date, "TRADE", provider, finalTime);
  expect(updated.id).not.toBe(first.id);
  expect(await db.weChatBillDifference.findFirst({ where: { billId: updated.id, open: true } })).toMatchObject({ code: "LOCAL_ONLY" });
  expect(await db.weChatBill.findUnique({ where: { id: first.id } })).toMatchObject({ current: false });
  const rows = await db.weChatBillRow.findMany({ where: { billId: first.id } });
  expect(JSON.stringify(rows, (_key, value) => typeof value === "bigint" ? String(value) : value)).not.toContain("private-openid");
  expect(await db.paymentReceipt.count({ where: { firstEvent: { orderId: order.id } } })).toBe(1);

  const refund = await requested(fixture);
  await executeRefund(refund.finance.id, refund.refund.id, refund.key, provider, true);
  gateway.refundState(refund.key, "SUCCESS");
  const refundNotice = gateway.refundNotification(refund.key);
  await recordWeChatRefund(await provider.verifyRefundNotification(refundNotice.raw, refundNotice.headers));
  const february = businessDate(nextDate);
  gateway.bills.set(february + ":TRADE", tradeCsv([[
    "2027-02-01 00:05:00", merchant, signed.activity.transaction_id, intent.outTradeNo, "REFUND", "CNY", "0.00",
    "0.00", "0.00", gateway.refunds.get(refund.key)!.id, refund.key, "SUCCESS", "120.00", "120.00", "-0.12", "",
  ]]));
  const refundBill = await importWeChatBill(february, "TRADE", provider, finalTime);
  expect(refundBill.pending).toBe(0);
  expect(await db.weChatBillDifference.count({ where: { billId: updated.id, code: "LOCAL_ONLY" } })).toBe(1);
});

it("releases reserved funds only after verified non-spend and allows a bounded new reservation", async () => {
  const [fixture, ops, finance] = await Promise.all([manualFact(), quoteUser("OPS"), quoteUser("FINANCE")]);
  const id = fixture.order.id;
  await confirmPurchaseFunding(finance.id, id, { bankReference: randomUUID(), settlementRef: randomUUID(),
    settledCents: 9_000, confirmedCents: 8_000, refundReserveCents: 4_000, expiresAt: new Date(Date.now() + 60_000).toISOString(), attested: true });
  const claim = () => updateProcurement(ops.id, id, { action: "claim", requestId: randomUUID(), offerId: fixture.offer.id });
  const first = await claim();
  await updateProcurement(ops.id, id, { action: "unknown", attemptId: first.attemptId!, reason: "供应商结果待查" });
  expect((await db.procurementReservation.findUnique({ where: { attemptId: first.attemptId! } }))?.status).toBe("HELD");
  await updateProcurement(ops.id, id, { action: "failed", attemptId: first.attemptId!, reason: "已核实明确未支出",
    evidenceRef: "ISOLATED-NOT-SPENT", attested: true });
  expect((await db.procurementReservation.findUnique({ where: { attemptId: first.attemptId! } }))?.status).toBe("RELEASED");
  const next = await claim();
  expect(next.status).toBe("PROCESSING");
  expect(await db.procurementReservation.count({ where: { orderId: id, status: "HELD" } })).toBe(1);
});
