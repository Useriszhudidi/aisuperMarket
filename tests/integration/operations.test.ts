import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { db } from "@/lib/db";
import { operationsDashboard } from "@/server/operations/dashboard";
import { customerDetail, listCustomers, recordCustomerFollowup } from "@/server/operations/customers";
import { listSupply } from "@/server/operations/supply";
import { listDemands, listQuotes } from "@/server/demands/read";
import { acceptQuote, createQuoteDraft, publishQuote, quoteConfirmation } from "@/server/demands/quotes";
import { changeDemand, createDemand, createManualDemand } from "@/server/demands/write";
import { listOrders } from "@/server/orders/read";
import { listDeliveries, listProcurement } from "@/server/fulfillment/read";
import { updateProcurement } from "@/server/fulfillment/procurement";
import { recordDelivery } from "@/server/fulfillment/delivery";
import { listRefunds, listSupport } from "@/server/aftercare/read";
import { requestRefundReview } from "@/server/aftercare/support";
import { decideRefund } from "@/server/aftercare/refunds";
import { listPaymentActivity } from "@/server/payments/read";
import { receiveMockNotification, simulateOrderPayment } from "@/server/payments/settlement";
import { signMockNotification } from "@/server/payments/mock";
import { mockMerchant } from "@/server/payments/config";
import { paymentFixture } from "./payment-fixture";
import { quoteDraft, quoteSupply, quoteUser } from "./quote-fixture";

afterAll(() => db.$disconnect());

type Dashboard = Awaited<ReturnType<typeof operationsDashboard>>;
function card(result: Dashboard, work: string) {
  return result.cards.find((entry) => new URL(entry.href, "http://local.test").searchParams.get("work") === work);
}
async function workCount(role: "OPS" | "ADMIN" | "FINANCE", work: string, scope: "LIVE" | "DEMO" = "LIVE", now?: Date) {
  const value = card(await operationsDashboard(role, { scope }, now), work);
  expect(value).toBeDefined();
  return value!.count;
}

it("counts the same new demand queue as its destination and preserves per-customer request idempotency", async () => {
  const [buyer, other, ops, finance] = await Promise.all([quoteUser("CUSTOMER"), quoteUser("CUSTOMER"), quoteUser("OPS"), quoteUser("FINANCE")]);
  const before = await workCount("OPS", "newDemand");
  const request = { description: "相同文字可用于独立需求", requestId: randomUUID(), source: "PERSONAL", confirmed: true } as const;
  const replays = await Promise.all(Array.from({ length: 5 }, () => createDemand(buyer.id, request)));
  expect(new Set(replays.map(({ id }) => id)).size).toBe(1);
  await createDemand(buyer.id, { ...request, requestId: randomUUID() });
  await createDemand(other.id, request);
  const lead = await createManualDemand(ops.id, { ...request, requestId: randomUUID(), legalRef: "ISOLATED-CONSENT", attested: true });
  expect((await listDemands({ scope: "LIVE", work: "unboundLeads", q: lead.id })).total).toBe(1);
  expect(await workCount("OPS", "newDemand")).toBe(before + 4);
  expect((await listDemands({ scope: "LIVE", work: "newDemand" })).total).toBe(before + 4);
  await changeDemand(ops.id, replays[0].id, { action: "claim" }, true);
  expect(await workCount("OPS", "newDemand")).toBe(before + 3);
  expect(card(await operationsDashboard(finance.role, {}), "newDemand")).toBeUndefined();
  expect(card(await operationsDashboard("OPS", {}), "paymentIssues")).toBeUndefined();
  await expect(operationsDashboard("CUSTOMER", {})).rejects.toMatchObject({ status: 403 });
});

it("stores private follow-up and ownership on one account without merging same-name records or exposing credentials", async () => {
  const [ops, anotherOps, finance, buyer] = await Promise.all([quoteUser("OPS"), quoteUser("OPS"), quoteUser("FINANCE"), quoteUser("CUSTOMER")]);
  const other = await db.user.create({ data: { name: buyer.name, email: `${randomUUID()}@example.test` } });
  const demo = await db.user.create({ data: { name: buyer.name, email: `${randomUUID()}@example.test`, isDemo: true } });
  const form = { requestId: randomUUID(), note: "仅运营可读的跟进记录", purpose: "BUSINESS",
    nextFollowupAt: new Date(Date.now() + 60_000).toISOString() } as const;
  await expect(recordCustomerFollowup(finance.id, buyer.id, form)).rejects.toMatchObject({ status: 403 });
  await Promise.all(Array.from({ length: 4 }, () => recordCustomerFollowup(ops.id, buyer.id, form)));
  await expect(recordCustomerFollowup(ops.id, buyer.id, { ...form, purpose: "PERSONAL" })).rejects.toMatchObject({ status: 409 });
  await expect(recordCustomerFollowup(anotherOps.id, buyer.id, { ...form, requestId: randomUUID() })).rejects.toMatchObject({ status: 403 });
  await expect(customerDetail("FINANCE", buyer.id)).rejects.toMatchObject({ status: 403 });
  await expect(customerDetail("CUSTOMER", buyer.id)).rejects.toMatchObject({ status: 403 });
  expect((await customerDetail("OPS", buyer.id))?.customerOperations).toMatchObject({
    ownerId: ops.id, purpose: "BUSINESS", followups: [{ note: form.note }],
  });
  expect((await customerDetail("OPS", other.id))?.customerOperations).toBeNull();
  expect(JSON.stringify((await listCustomers("OPS", { q: buyer.id })).rows)).not.toContain(buyer.email);
  expect((await listCustomers("OPS", { q: demo.id })).total).toBe(0);
  expect((await listCustomers("OPS", { q: demo.id, scope: "DEMO" })).total).toBe(1);
  expect(await db.customerFollowup.count({ where: { customerId: buyer.id } })).toBe(1);
});

it("uses quote expiry and the recorded payment deadline independently", async () => {
  const [buyer, ops, supply] = await Promise.all([quoteUser("CUSTOMER"), quoteUser("OPS"), quoteSupply(false)]);
  const demand = await createDemand(buyer.id, { requestId: randomUUID(), description: "希望采购一套定制方案", source: "ENTERPRISE", confirmed: true });
  await changeDemand(ops.id, demand.id, { action: "claim" }, true);
  await changeDemand(ops.id, demand.id, { action: "match", offerId: supply.offer.id }, true);
  expect((await listDemands({ work: "prepareQuote", scope: "LIVE", q: demand.id })).total).toBe(1);
  const draft = await createQuoteDraft(ops.id, demand.id, quoteDraft());
  await publishQuote(ops.id, draft.id);
  const row = await db.quoteVersion.findUniqueOrThrow({ where: { id: draft.id } });
  expect((await listQuotes({ work: "dueQuote", scope: "LIVE", q: draft.id })).total).toBe(1);
  expect((await listQuotes({ work: "dueQuote", scope: "LIVE", q: draft.id }, row.expiresAt)).total).toBe(0);
  const { id } = await acceptQuote(buyer.id, draft.id, { confirmation: quoteConfirmation(buyer.id, row), accepted: true });
  const order = await db.order.findUniqueOrThrow({ where: { id } });
  expect((await listOrders({ staff: true }, { work: "awaitingQuotePayment", scope: "LIVE", q: order.number }, new Date(+order.expiresAt - 1))).total).toBe(1);
  expect((await listOrders({ staff: true }, { work: "awaitingQuotePayment", scope: "LIVE", q: order.number }, order.expiresAt)).total).toBe(0);
  expect(await db.procurement.count({ where: { orderId: id } })).toBe(0);
});

it("removes resolved procurement and delivery tasks with exact deadline boundaries and mock separation", async () => {
  const fixture = await paymentFixture();
  const ops = await quoteUser("OPS");
  const key = { scope: "DEMO", q: fixture.order.number } as const;
  expect((await listProcurement({ ...key, work: "pendingProcurement" })).total).toBe(0);
  await simulateOrderPayment(fixture.buyer.id, fixture.order.id);
  expect((await listProcurement({ ...key, work: "pendingProcurement" })).total).toBe(1);
  expect((await listProcurement({ ...key, scope: "LIVE", work: "pendingProcurement" })).total).toBe(0);
  const claim = await updateProcurement(ops.id, fixture.order.id, { action: "claim", offerId: fixture.offer.id, requestId: randomUUID() });
  expect((await listProcurement({ ...key, work: "pendingProcurement" })).total).toBe(0);
  await updateProcurement(ops.id, fixture.order.id, { action: "unknown", attemptId: claim.attemptId!, reason: "渠道结果待核验" });
  expect((await listProcurement({ ...key, work: "unknownProcurement" })).total).toBe(1);
  const eta = new Date(Date.now() + 300_000);
  await updateProcurement(ops.id, fixture.order.id, { action: "confirm", attemptId: claim.attemptId!, externalOrderRef: randomUUID(),
    evidenceRef: "DEMO-VERIFIED-ETA", eta: eta.toISOString(), actualCostCents: 3800, attested: true });
  expect((await listProcurement({ ...key, work: "unknownProcurement" })).total).toBe(0);
  expect((await listDeliveries({ ...key, work: "pendingDelivery" }, eta)).total).toBe(1);
  expect((await listDeliveries({ ...key, work: "lateDelivery" }, eta)).total).toBe(0);
  const later = new Date(+eta + 1);
  expect((await listDeliveries({ ...key, work: "lateDelivery" }, later)).total).toBe(1);
  expect(await workCount("OPS", "lateDelivery", "DEMO", later)).toBe((await listDeliveries({ scope: "DEMO", work: "lateDelivery" }, later)).total);
  await recordDelivery(ops.id, fixture.order.id, { requestId: randomUUID(), event: "HANDOVER",
    summary: "隔离验收演示交付", instructions: "按已有说明查收演示材料。" });
  expect((await listDeliveries({ ...key, work: "lateDelivery" }, later)).total).toBe(0);
});

it("keeps financial queues scoped and supply reminders on the same seven-day boundary", async () => {
  const [fixture, supply, finance] = await Promise.all([paymentFixture(), quoteSupply(false), quoteUser("FINANCE")]);
  await simulateOrderPayment(fixture.buyer.id, fixture.order.id);
  const refund = await requestRefundReview(fixture.buyer.id, fixture.order.id, { reason: "QUALITY", requestKey: randomUUID() });
  const key = { scope: "DEMO", q: fixture.order.number } as const;
  expect((await listRefunds({ ...key, work: "refundApproval" })).total).toBe(1);
  expect((await listSupport({ staff: "FINANCE" }, { ...key, work: "openSupport" })).total).toBe(1);
  await decideRefund(finance.id, refund.id, { action: "approve", note: "演示记录已校验" });
  expect((await listRefunds({ ...key, work: "refundApproval" })).total).toBe(0);
  expect((await listRefunds({ ...key, work: "refundVerification" })).total).toBe(1);
  const now = new Date();
  const validUntil = new Date(+now + 7 * 86_400_000);
  await db.supplierOffer.update({ where: { id: supply.offer.id }, data: { validUntil } });
  const search = { scope: "LIVE", q: supply.offer.label };
  expect((await listSupply(search, now)).total).toBe(1);
  expect((await listSupply(search, new Date(+now - 1))).total).toBe(0);
  expect((await listSupply({ ...search, days: "14" }, new Date(+now - 1))).total).toBe(1);
  expect((await listSupply(search, validUntil)).total).toBe(0);
  expect((await listSupply({ ...search, state: "expired" }, validUntil)).total).toBe(1);
  const source = await operationsDashboard("ADMIN", {}, now);
  expect(source.cards.find((card) => card.href.includes("state=due"))?.count).toBe((await listSupply({ scope: "LIVE" }, now)).total);

  const notification = { merchantRef: mockMerchant, eventKey: randomUUID(), orderId: fixture.order.id, orderNumber: fixture.order.number,
    externalRef: randomUUID(), amountCents: fixture.order.totalCents + 1, currencyCode: "CNY", state: "SUCCEEDED", receivedAt: new Date().toISOString() };
  const body = JSON.stringify(notification);
  await receiveMockNotification(body, signMockNotification(body));
  expect((await listPaymentActivity({ ...key, work: "paymentIssues" })).total).toBe(1);
  expect((await listPaymentActivity({ ...key, scope: "LIVE", work: "paymentIssues" })).total).toBe(0);
});
