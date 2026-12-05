import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { db } from "@/lib/db";
import { csv } from "@/lib/reporting/csv";
import { reportWindow } from "@/lib/reporting/period";
import { createDemand, changeDemand } from "@/server/demands/write";
import { acceptQuote, createQuoteDraft, publishQuote, quoteConfirmation } from "@/server/demands/quotes";
import { simulateOrderPayment } from "@/server/payments/settlement";
import { analyticsReport, reportFunnel, salesRanking } from "@/server/reporting/analytics";
import { financeMovements, financeOrders, financeReport } from "@/server/reporting/finance";
import { reconciliationReport } from "@/server/reporting/reconciliation";
import { abnormalReceipt, reportOrder, reportRefund } from "./reporting-fixture";
import { quoteDraft, quoteSupply, quoteUser } from "./quote-fixture";

const d = (iso: string) => new Date(iso);
const jan31 = { period: "custom", from: "2025-01-31", to: "2025-01-31" };
const feb = { period: "custom", from: "2025-02-01", to: "2025-02-05" };
const asOf = d("2025-02-06T06:00:00Z");
const start = d("2025-01-31T15:40:00Z");
const paid = d("2025-01-31T15:45:00Z");
const spent = d("2025-01-31T15:55:00Z");
const returned = d("2025-02-03T02:00:00Z");
let completed: Awaited<ReturnType<typeof reportOrder>>;
let crossed: Awaited<ReturnType<typeof reportOrder>>;

beforeAll(async () => {
  await reportOrder({ placed: d("2025-01-30T08:00:00Z"), pay: d("2025-01-30T08:02:00Z"), amount: 50_000,
    cost: 12_000, expenseDate: d("2025-01-30T08:05:00Z"), fee: 500, delivered: true });
  completed = await reportOrder({ placed: start, pay: paid, amount: 40_000, cost: 14_000, expenseDate: spent, fee: 500, delivered: true });
  await reportOrder({ placed: start, amount: 8_000 });
  await reportOrder({ placed: start, pay: paid, amount: 20_000 });
  await reportOrder({ placed: start, pay: paid, amount: 12_000, cost: 3_000, expenseDate: null });
  crossed = await reportOrder({ placed: d("2025-01-31T15:58:00Z"), pay: d("2025-01-31T16:01:00Z"), amount: 18_000 });
  await reportOrder({ placed: start, pay: paid, amount: 7000, demo: true });
  await reportRefund(completed, returned, { recovered: 5000, fee: 100, abnormal: true });
  await abnormalReceipt(completed, "DUPLICATE_PAYMENT", 6500, "CNY", returned);
  await abnormalReceipt(crossed, "LATE_PAYMENT", 1000, "CNY", returned);
  await abnormalReceipt(completed, "CURRENCY_MISMATCH", 299, "USD", returned);
});
afterAll(async () => { await db.$disconnect(); });

it("posts each isolated inflow and outflow in its occurrence period, without adding different currencies", async () => {
  const clean = await financeReport("FINANCE", { ...jan31, from: "2025-01-30", to: "2025-01-30" }, asOf);
  expect(clean).toMatchObject({ sales: BigInt(50_000), spend: BigInt(12_000), fee: BigInt(500), contribution: BigInt(37_500), incomplete: false });
  const jan = await financeReport("FINANCE", jan31, asOf);
  expect(jan).toMatchObject({ sales: BigInt(72_000), spend: BigInt(14_000), fee: BigInt(500), refunds: BigInt(0),
    incomplete: true, contribution: null, eligibility: { orderCount: 5, orderCents: BigInt(98_000), incompleteTime: 1, unknownCost: 2, unknownFee: 3 } });
  const next = await financeReport("FINANCE", feb, asOf);
  expect(next).toMatchObject({ sales: BigInt(18_000), refunds: BigInt(40_000), netRevenue: BigInt(-22_000),
    recovered: BigInt(5000), netSpend: BigInt(-5000), feeRecovered: BigInt(100), netFee: BigInt(-100), contribution: null });
  expect(next.totals).toEqual(expect.arrayContaining([
    { kind: "ABNORMAL_RECEIPT", currency: "CNY", total: BigInt(7500), count: 2 },
    { kind: "ABNORMAL_RECEIPT", currency: "USD", total: BigInt(299), count: 1 },
    { kind: "ABNORMAL_RETURN", currency: "USD", total: BigInt(300), count: 1 },
  ]));
  expect(next.trend).toContainEqual({ date: "2025-02-01", sales: BigInt(18_000), refunds: BigInt(0) });
  const demo = await financeReport("ADMIN", { ...jan31, scope: "DEMO" }, asOf);
  expect(demo.sales).toBe(BigInt(7000));
  expect(demo.eligibility.orderCount).toBe(1);
});

it("carrys the same order cohort into later accounting periods and keeps verified spend with no known date", async () => {
  const batch = await financeReport("ADMIN", { ...jan31, basis: "order" }, asOf);
  expect(batch).toMatchObject({ sales: BigInt(90_000), refunds: BigInt(40_000), spend: BigInt(17_000), recovered: BigInt(5000),
    netSpend: BigInt(12_000), fee: BigInt(500), feeRecovered: BigInt(100), contribution: null, eligibility: { pendingCostCents: BigInt(8000) } });
  const saleBatch = await financeReport("ADMIN", { ...jan31, basis: "sale" }, asOf);
  expect(saleBatch.sales).toBe(BigInt(72_000));
  expect(saleBatch.refunds).toBe(BigInt(40_000));
  const beforeRefund = await financeReport("ADMIN", { ...jan31, basis: "order" }, d("2025-02-02T00:00:00Z"));
  expect(beforeRefund.recovered).toBe(BigInt(0));
  expect(beforeRefund.refunds).toBe(BigInt(0));
  const order = await financeOrders("FINANCE", { ...jan31, q: completed.order.number });
  expect(order.rows).toMatchObject([{ sales: BigInt(40_000), refunds: BigInt(40_000), cost: BigInt(14_000), recovery: BigInt(5000),
    charged: BigInt(500), feeRecovery: BigInt(100), purchased: true }]);
  const originalExpense = await financeOrders("FINANCE", { ...jan31, q: crossed.order.number });
  expect(originalExpense.rows[0].cost).toBeNull();
  expect((await financeMovements("FINANCE", { ...feb, dataset: "purchase" })).rows).toMatchObject([{ kind: "RECOVERY", cents: 5000 }]);
  expect((await reconciliationReport("FINANCE", { ...feb, kind: "DUPLICATE_PAYMENT" })).rows).toMatchObject([{ code: "DUPLICATE_PAYMENT", state: "待核查" }]);
});

it("validates Beijing calendar boundaries and the positive unpaid balance without guessing expired revenue", async () => {
  const at = d("2025-03-01T16:00:01Z");
  expect(reportWindow({ period: "today" }, "cash", at)?.start.toISOString()).toBe("2025-03-01T16:00:00.000Z");
  expect(reportWindow({ period: "yesterday" }, "cash", at)?.to).toBe("2025-03-01");
  expect(reportWindow({ period: "month" }, "cash", at)?.from).toBe("2025-03-01");
  expect(reportWindow({ period: "custom", from: "2025-02-30", to: "2025-03-02" }, "cash", at)).toBeNull();
  const fresh = d("2025-03-01T16:01:00Z");
  await reportOrder({ placed: fresh, amount: 9988 });
  const pending = await financeReport("ADMIN", { period: "today" }, d("2025-03-01T16:10:00Z"));
  expect(pending.eligibility).toMatchObject({ awaitingCents: BigInt(9988), orderCount: 1 });
  expect(pending.sales).toBe(BigInt(0));
  const expired = await financeReport("ADMIN", { period: "today" }, d("2025-03-01T17:00:00Z"));
  expect(expired.eligibility.awaitingCents).toBe(BigInt(0));
});

it("limits the page and checks authorized reads, ranking, reconciliation, and CSV cell escaping", async () => {
  const location = { period: "custom", from: "2025-03-03", to: "2025-03-03" };
  const placed = d("2025-03-03T03:00:00Z");
  for (let i = 0; i < 16; i++) await reportOrder({ placed, amount: 1890 });
  const second = await financeOrders("FINANCE", { ...location, page: "2" });
  expect(second).toMatchObject({ page: 2, pages: 2, total: 16 });
  expect(second.rows).toHaveLength(1);
  expect((await financeOrders("FINANCE", { ...location, state: "paid" })).total).toBe(0);
  await expect(financeReport("OPS", jan31)).rejects.toMatchObject({ status: 403 });
  await expect(financeOrders("CUSTOMER", jan31)).rejects.toMatchObject({ status: 403 });
  await expect(reconciliationReport("OPS", jan31)).rejects.toMatchObject({ status: 403 });
  await expect(analyticsReport("FINANCE", jan31)).rejects.toMatchObject({ status: 403 });
  await expect(salesRanking("OPS", jan31)).rejects.toMatchObject({ status: 403 });
  const analytics = await analyticsReport("OPS", jan31, asOf);
  expect(analytics.overview).toMatchObject({ orders: 5, paid: 4, refunds: 1, procurement: 4, delivery: 1, accepted: 1, gross: null });
  expect(analytics.products.every((p) => p.gross === null)).toBe(true);
  expect((await salesRanking("FINANCE", jan31)).rows.reduce((sum, p) => sum + (p.gross ?? BigInt(0)), BigInt(0))).toBe(BigInt(90_000));
  expect(csv([["=1+1", " \t@demo", '+quote,"x"', BigInt(300), -7]])).toContain(`"'=1+1","' \t@demo","'+quote,""x""",300,-7\r\n`);
});

it("deduplicates competing quote versions and preserves trusted funnel progress", async () => {
  const [buyer, ops, supply] = await Promise.all([quoteUser("CUSTOMER"), quoteUser("OPS"), quoteSupply()]);
  await db.user.update({ where: { id: buyer.id }, data: { isDemo: true } });
  const query = { period: "today", scope: "DEMO" };
  const before = await reportFunnel("OPS", query);
  const demand = await createDemand(buyer.id, { source: "GUIDE", requestId: randomUUID(), confirmed: true, description: "希望定制隔离工作流" });
  await changeDemand(ops.id, demand.id, { action: "claim" }, true);
  await changeDemand(ops.id, demand.id, { action: "match", offerId: supply.offer.id }, true);
  const prior = await createQuoteDraft(ops.id, demand.id, quoteDraft());
  await publishQuote(ops.id, prior.id);
  const refreshed = await createQuoteDraft(ops.id, demand.id, quoteDraft());
  await publishQuote(ops.id, refreshed.id);
  const version = await db.quoteVersion.findUniqueOrThrow({ where: { id: refreshed.id } });
  const order = await acceptQuote(buyer.id, version.id, { accepted: true, confirmation: quoteConfirmation(buyer.id, version) });
  await simulateOrderPayment(buyer.id, order.id);
  const result = await reportFunnel("OPS", query);
  for (const stage of ["submitted","followed","matched","quoted","accepted","ordered","paid"] as const) {
    expect(result.funnel[stage]).toBe(before.funnel[stage] + 1);
  }
  expect((await db.quoteVersion.findUniqueOrThrow({ where: { id: prior.id } })).status).toBe("WITHDRAWN");
});

it("keeps procurement cost after a full refund when the supplier has not returned any funds", async () => {
  const fixture = await reportOrder({ placed: d("2025-04-08T01:00:00Z"), pay: d("2025-04-08T01:04:00Z"),
    amount: 30_000, cost: 8000, expenseDate: d("2025-04-08T01:06:00Z"), fee: 90, delivered: true });
  await reportRefund(fixture, d("2025-04-09T01:00:00Z"));
  const result = await financeReport("FINANCE", { period: "custom", from: "2025-04-08", to: "2025-04-08", basis: "order" }, d("2025-04-11T01:00:00Z"));
  expect(result).toMatchObject({ netRevenue: BigInt(0), recovered: BigInt(0), netSpend: BigInt(8000),
    netFee: BigInt(90), contribution: BigInt(-8090), incomplete: false });
});
