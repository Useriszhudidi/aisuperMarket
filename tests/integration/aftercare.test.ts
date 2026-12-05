import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { db } from "@/lib/db";
import { supportCreate, financeAction } from "@/lib/aftercare/validation";
import { orderFinance, recordAbnormalReview, recordPaymentFee, recordSupplierRecovery } from "@/server/aftercare/ledger";
import { supportDetail } from "@/server/aftercare/read";
import { decideRefund, executeRefund, prepareRefund, queryMockRefund, receiveMockRefund, withdrawRefund } from "@/server/aftercare/refunds";
import { createSupport, requestRefundReview, updateSupport } from "@/server/aftercare/support";
import { acceptDelivery, recordDelivery } from "@/server/fulfillment/delivery";
import { updateProcurement } from "@/server/fulfillment/procurement";
import { cancelOrder } from "@/server/orders/write";
import { findOwnedOrder } from "@/server/orders/read";
import { mockMerchant } from "@/server/payments/config";
import { signMockNotification, signMockRefundNotification } from "@/server/payments/mock";
import { receiveMockNotification, simulateOrderPayment } from "@/server/payments/settlement";
import { paymentFixture } from "./payment-fixture";

type Fixture = Awaited<ReturnType<typeof paymentFixture>>;
const used = () => ({ requestKey: randomUUID() });
const approve = { action: "approve", note: "隔离账单已核对" } as const;
const handover = () => ({ requestId: randomUUID(), event: "HANDOVER" as const, summary: "隔离演示交付", instructions: "隔离验收说明" });
afterAll(async () => { await db.$disconnect(); });

const user = (role: "CUSTOMER" | "FINANCE" | "OPS" | "ADMIN") =>
  db.user.create({ data: { name: `验收 ${role}`, role, email: `${randomUUID()}@example.test` } });
const paid = async () => {
  const fixture = await paymentFixture();
  await simulateOrderPayment(fixture.buyer.id, fixture.order.id);
  return fixture;
};
const request = ({ buyer, order }: Fixture) => requestRefundReview(buyer.id, order.id, { reason: "QUALITY", ...used() });
const claim = (ops: string, order: Fixture) => updateProcurement(ops, order.order.id, {
  action: "claim", offerId: order.offer.id, requestId: randomUUID(),
});
const confirm = (ops: string, order: Fixture, attemptId: string) => updateProcurement(ops, order.order.id, {
  action: "confirm", attemptId, externalOrderRef: randomUUID(), evidenceRef: "TEST-EXPENSE", actualCostCents: 3900,
  eta: new Date().toISOString(), attested: true,
});
const signResult = (value: unknown) => {
  const body = JSON.stringify(value);
  return receiveMockRefund(body, signMockRefundNotification(body));
};

it("isolates support and refunds across buyers and separates finance access, operations and the public timeline", async () => {
  const order = await paid();
  const [other, ops, finance] = await Promise.all([user("CUSTOMER"), user("OPS"), user("FINANCE")]);
  const ticketInput = { orderId: order.order.id, ...used(), kind: "USAGE", subject: "如何配置演示工具", body: "客户问题描述" } as const;
  await expect(createSupport(other.id, ticketInput)).rejects.toMatchObject({ status: 404 });
  const ticket = await createSupport(order.buyer.id, ticketInput);
  expect(await supportDetail({ buyerId: other.id }, ticket.id)).toBeNull();
  expect(await supportDetail({ staff: "FINANCE" }, ticket.id)).toBeNull();
  await expect(updateSupport(other.id, ticket.id, false, { action: "reply", ...used(), body: "另一个买家的消息" })).rejects.toMatchObject({ status: 404 });
  await expect(updateSupport(finance.id, ticket.id, true, { action: "claim" })).rejects.toMatchObject({ status: 403 });
  await updateSupport(ops.id, ticket.id, true, { action: "claim" });
  await updateSupport(ops.id, ticket.id, true, { action: "reply", ...used(), body: "请使用演示指引。" });
  await updateSupport(order.buyer.id, ticket.id, false, { action: "reply", ...used(), body: "已经看到指引。" });
  await updateSupport(ops.id, ticket.id, true, { action: "resolve" });
  await updateSupport(order.buyer.id, ticket.id, false, { action: "reopen" });
  expect((await supportDetail({ buyerId: order.buyer.id }, ticket.id))?.messages).toHaveLength(3);
  const refund = await request(order);
  await expect(withdrawRefund(other.id, refund.id)).rejects.toMatchObject({ status: 404 });
  await expect(decideRefund(ops.id, refund.id, approve)).rejects.toMatchObject({ status: 403 });
  await expect(executeRefund(ops.id, refund.id, randomUUID())).rejects.toMatchObject({ status: 403 });
  await expect(queryMockRefund(ops.id, refund.id)).rejects.toMatchObject({ status: 403 });
  await decideRefund(ops.id, refund.id, { action: "suggest", note: "OPS-INTERNAL-SUGGESTION" });
  await decideRefund(finance.id, refund.id, { action: "reject", note: "已说明退款申请的复核原因" });
  const publicDetail = JSON.stringify(await supportDetail({ buyerId: order.buyer.id }, refund.ticketId));
  expect(publicDetail).toContain("已说明退款申请的复核原因");
  expect(publicDetail).not.toMatch(/OPS-INTERNAL-SUGGESTION|evidenceRef|supplier/i);
  expect((await supportDetail({ staff: "FINANCE" }, refund.ticketId))?.messages).toEqual([]);
});

it("binds one full refund to verified payment and deduplicates requests, concurrent finance actions and signed results", async () => {
  const fixture = await paid();
  const finance = await user("FINANCE");
  const refunds = await Promise.all(Array.from({ length: 10 }, () => request(fixture)));
  expect(new Set(refunds.map(({ id }) => id)).size).toBe(1);
  const { id } = refunds[0];
  expect(supportCreate.safeParse({
    orderId: fixture.order.id, kind: "REFUND", ...used(), reason: "QUALITY", subject: "退款申请", body: "可信退款检查",
    amountCents: fixture.order.totalCents + 1,
  }).success).toBe(false);
  expect(financeAction.safeParse({ action: "execute", requestKey: randomUUID(), amountCents: 1 }).success).toBe(false);
  const approvals = await Promise.all(Array.from({ length: 8 }, () => decideRefund(finance.id, id, approve)));
  expect(approvals.filter((entry) => !("replayed" in entry))).toHaveLength(1);
  await expect(db.refund.update({ where: { id }, data: { status: "SUCCEEDED" } })).rejects.toThrow();
  await Promise.all(Array.from({ length: 10 }, () => executeRefund(finance.id, id, randomUUID())));
  expect(await db.refundAttempt.count({ where: { refundId: id } })).toBe(1);
  const attempt = await db.refundAttempt.findFirstOrThrow({ where: { refundId: id } });
  const signed = await db.mockRefundTransfer.findUniqueOrThrow({ where: { requestKey: attempt.requestKey } });
  const raw = JSON.stringify(signed.payload);
  await expect(receiveMockRefund(raw, "f".repeat(64))).rejects.toMatchObject({ status: 403 });
  await Promise.all(Array.from({ length: 14 }, () => signResult(signed.payload)));
  expect(await db.refundTransfer.findMany({ where: { refundId: id } })).toMatchObject([{ credited: true, amountCents: fixture.order.totalCents }]);
  expect(await db.refund.findUnique({ where: { id } })).toMatchObject({ status: "SUCCEEDED", amountCents: fixture.order.totalCents });
  expect((await findOwnedOrder(fixture.buyer.id, fixture.order.id))?.state).toBe("REFUNDED");
});

it("keeps unknown results processing, refuses blind retries and verifies failure before a single new attempt", async () => {
  const fixture = await paid();
  const finance = await user("FINANCE");
  const refund = await request(fixture);
  await decideRefund(finance.id, refund.id, approve);
  const key = randomUUID();
  const prepared = await prepareRefund(finance.id, refund.id, key);
  expect(await queryMockRefund(finance.id, refund.id)).toEqual({ status: "PROCESSING", pending: true });
  expect(await db.refundAttempt.findUnique({ where: { requestKey: key } })).toMatchObject({ status: "UNKNOWN" });
  await executeRefund(finance.id, refund.id, randomUUID());
  expect(await db.refundAttempt.count({ where: { refundId: refund.id } })).toBe(1);

  const base = { ...prepared.intent!, occurredAt: new Date().toISOString() };
  await signResult({ ...base, status: "SUCCEEDED", externalRef: "TEST-EXCESS-REFUND", amountCents: fixture.order.totalCents + 1 });
  await signResult({ ...base, status: "SUCCEEDED", externalRef: "TEST-FOREIGN-REFUND", currencyCode: "USD" });
  expect(await db.refund.findUnique({ where: { id: refund.id } })).toMatchObject({ status: "PROCESSING" });
  expect(await db.refundTransfer.count({ where: { refundId: refund.id, credited: false } })).toBe(2);
  // The original provider now confirms that a different clean operation definitively failed.
  const clean = await paid();
  const cleanRefund = await request(clean);
  await decideRefund(finance.id, cleanRefund.id, approve);
  const oldKey = randomUUID();
  const old = await prepareRefund(finance.id, cleanRefund.id, oldKey);
  const failed = { ...old.intent!, occurredAt: new Date().toISOString(), status: "FAILED", externalRef: `failed-${oldKey}` };
  await signResult(failed);
  expect(await db.refund.findUnique({ where: { id: cleanRefund.id } })).toMatchObject({ status: "FAILED" });
  await expect(executeRefund(finance.id, cleanRefund.id, randomUUID())).rejects.toMatchObject({ status: 409 });
  const ops = await user("OPS");
  await expect(claim(ops.id, clean)).rejects.toMatchObject({ status: 409 });
  await db.mockRefundTransfer.create({ data: { requestKey: oldKey, payload: failed } });
  expect(await executeRefund(finance.id, cleanRefund.id, randomUUID())).toMatchObject({ status: "SUCCEEDED" });
  expect(await db.refundAttempt.count({ where: { refundId: cleanRefund.id } })).toBe(2);
  const late = { ...old.intent!, occurredAt: new Date().toISOString(), status: "SUCCEEDED", externalRef: `late-${oldKey}` };
  await signResult(late);
  expect(await db.refundTransfer.findMany({ where: { refundId: cleanRefund.id }, orderBy: { credited: "desc" } })).toMatchObject([
    { credited: true }, { credited: false },
  ]);
});

it("serializes procurement and delivery with refund requests, preserving any already claimed expense", async () => {
  const fixture = await paid();
  const [ops, finance] = await Promise.all([user("OPS"), user("FINANCE")]);
  const [claimResult, refundResult] = await Promise.allSettled([claim(ops.id, fixture), request(fixture)]);
  expect(refundResult.status).toBe("fulfilled");
  if (refundResult.status !== "fulfilled") throw refundResult.reason;
  if (claimResult.status === "fulfilled") {
    await expect(decideRefund(finance.id, refundResult.value.id, approve)).rejects.toMatchObject({ status: 409 });
    await confirm(ops.id, fixture, claimResult.value.attemptId!);
  } else expect(claimResult.reason).toMatchObject({ status: 409 });
  await decideRefund(finance.id, refundResult.value.id, approve);
  await executeRefund(finance.id, refundResult.value.id, randomUUID());
  await expect(claim(ops.id, fixture)).rejects.toMatchObject({ status: 409 });
  await expect(recordDelivery(ops.id, fixture.order.id, handover())).rejects.toMatchObject({ status: 409 });

  const second = await paid();
  const intent = await claim(ops.id, second);
  await confirm(ops.id, second, intent.attemptId!);
  const [delivery, requestResult] = await Promise.allSettled([recordDelivery(ops.id, second.order.id, handover()), request(second)]);
  expect(requestResult.status).toBe("fulfilled");
  if (delivery.status === "rejected") expect(delivery.reason).toMatchObject({ status: 409 });
  await expect(recordDelivery(ops.id, second.order.id, { ...handover(), event: "SUPPLEMENT" })).rejects.toMatchObject({ status: 409 });
});

it("refunds an accepted order while preserving its history and distinct expense, recovery and fee balances", async () => {
  const fixture = await paid();
  const [ops, finance] = await Promise.all([user("OPS"), user("FINANCE")]);
  const intent = await claim(ops.id, fixture);
  await confirm(ops.id, fixture, intent.attemptId!);
  const delivery = await recordDelivery(ops.id, fixture.order.id, handover());
  await acceptDelivery(fixture.buyer.id, fixture.order.id, delivery.id);
  const refund = await request(fixture);
  await decideRefund(finance.id, refund.id, approve);
  await executeRefund(finance.id, refund.id, randomUUID());
  expect(await db.order.findUnique({ where: { id: fixture.order.id } })).toMatchObject({ status: "COMPLETED" });
  expect(await db.deliveryVersion.count({ where: { delivery: { orderId: fixture.order.id } } })).toBe(1);
  await expect(recordDelivery(ops.id, fixture.order.id, { ...handover(), event: "SUPPLEMENT" })).rejects.toMatchObject({ status: 409 });
  const spend = await db.procurementSpend.findFirstOrThrow({ where: { procurement: { orderId: fixture.order.id } } });
  const receipt = await db.paymentReceipt.findFirstOrThrow({ where: { firstEvent: { orderId: fixture.order.id } } });
  const ledger = { amountCents: 500, externalRef: "TEST-RECOVERY", evidenceRef: "TEST-RECOVERY-BANK", occurredAt: new Date().toISOString(), attested: true as const };
  expect(await orderFinance(fixture.order.id, true)).toMatchObject({ actualProcurementCents: 3900, supplierRecoveredCents: null });
  await expect(recordSupplierRecovery(ops.id, spend.id, ledger)).rejects.toMatchObject({ status: 403 });
  const recovery = await Promise.all(Array.from({ length: 10 }, () => recordSupplierRecovery(finance.id, spend.id, ledger)));
  expect(new Set(recovery.map(({ id }) => id)).size).toBe(1);
  await expect(recordSupplierRecovery(finance.id, spend.id, { ...ledger, externalRef: "OTHER-RECOVERY", amountCents: 3900 })).rejects.toMatchObject({ status: 409 });
  await recordPaymentFee(finance.id, receipt.id, { ...ledger, kind: "CHARGED", amountCents: 50, externalRef: "TEST-FEE" });
  await recordPaymentFee(finance.id, receipt.id, { ...ledger, kind: "RECOVERED", amountCents: 12, externalRef: "TEST-FEE-RECOVERY" });
  expect(await orderFinance(fixture.order.id, true)).toMatchObject({
    actualProcurementCents: 3900, supplierRecoveredCents: 500, refundedCents: fixture.order.totalCents, feeChargedCents: 50, feeRecoveredCents: 12,
  });
  expect(await orderFinance(fixture.order.id)).toMatchObject({ payment: null, actualProcurementCents: null, refundedCents: null });
});

it("keeps duplicate and late receipts outside the order refund allowance and only records abnormal reviews", async () => {
  const fixture = await paid();
  const cancelled = await paymentFixture();
  const finance = await user("FINANCE");
  await cancelOrder(cancelled.buyer.id, cancelled.order.id);
  for (const [order, label] of [[fixture.order, "duplicate"], [cancelled.order, "late"]] as const) {
    const ref = `${label}-${randomUUID()}`;
    const raw = JSON.stringify({ merchantRef: mockMerchant, externalRef: ref, eventKey: `notify-${ref}`,
      orderId: order.id, orderNumber: order.number, state: "SUCCEEDED", amountCents: order.totalCents, currencyCode: "CNY", receivedAt: new Date().toISOString() });
    expect(await receiveMockNotification(raw, signMockNotification(raw))).toMatchObject({ outcome: "EXCEPTION" });
    const receipt = await db.paymentReceipt.findUniqueOrThrow({ where: { provider_externalRef: { provider: "mock", externalRef: ref } } });
    expect(receipt.paymentId).toBeNull();
    const review = await recordAbnormalReview(finance.id, receipt.id, { ...used(), evidenceRef: "TEST-BANK-REF", note: "待人工核查异常实收" });
    expect(review.id).toBeTruthy();
  }
  await expect(request(cancelled)).rejects.toMatchObject({ status: 409 });
  const refund = await request(fixture);
  await decideRefund(finance.id, refund.id, approve);
  await executeRefund(finance.id, refund.id, randomUUID());
  expect(await orderFinance(fixture.order.id, true)).toMatchObject({ abnormalReceipts: [{ amountCents: fixture.order.totalCents }],
    refundedCents: fixture.order.totalCents });
});

it("revalidates the chosen offer after releasing a refund freeze", async () => {
  const fixture = await paid();
  const ops = await user("OPS");
  const received = await claim(ops.id, fixture);
  await confirm(ops.id, fixture, received.attemptId!);
  const refund = await request(fixture);
  await withdrawRefund(fixture.buyer.id, refund.id);
  await db.supplierOffer.update({ where: { id: fixture.offer.id }, data: { costCents: 5000 } });
  await expect(recordDelivery(ops.id, fixture.order.id, handover())).rejects.toMatchObject({ status: 409 });
  await db.supplierOffer.update({ where: { id: fixture.offer.id }, data: { costCents: 4000 } });
  await expect(recordDelivery(ops.id, fixture.order.id, handover())).resolves.toMatchObject({ id: expect.any(String) });
});

it("closing a support ticket preserves the refund and fulfillment freeze", async () => {
  const fixture = await paid();
  const ops = await user("OPS");
  const refund = await request(fixture);
  await updateSupport(ops.id, refund.ticketId, true, { action: "claim" });
  await updateSupport(ops.id, refund.ticketId, true, { action: "close" });

  expect(await db.supportTicket.findUnique({ where: { id: refund.ticketId } })).toMatchObject({ status: "CLOSED" });
  expect(await db.refund.findUnique({ where: { id: refund.id } })).toMatchObject({ status: "REQUESTED", ticketId: refund.ticketId });
  await expect(claim(ops.id, fixture)).rejects.toMatchObject({ status: 409, message: "订单存在退款冻结。" });
  expect(await db.procurementAttempt.count({ where: { procurement: { orderId: fixture.order.id } } })).toBe(0);
  expect(await db.refundTransfer.count({ where: { refundId: refund.id } })).toBe(0);
});
