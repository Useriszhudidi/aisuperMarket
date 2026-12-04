import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { db } from "@/lib/db";
import { acceptDelivery, readDeliverySecret, readRecipient, recordDelivery, requestRefundReview, saveRecipient } from "@/server/fulfillment/delivery";
import { updateProcurement } from "@/server/fulfillment/procurement";
import { ownedFulfillment } from "@/server/fulfillment/read";
import { simulateOrderPayment } from "@/server/payments/settlement";
import { paymentFixture } from "./payment-fixture";

afterAll(async () => { await db.$disconnect(); });

async function actor(role: "OPS" | "FINANCE" | "CUSTOMER" = "OPS") {
  return db.user.create({ data: { role, name: "隔离验收角色", email: `${randomUUID()}@example.test` } });
}

type Fixture = Awaited<ReturnType<typeof paymentFixture>>;
const claim = (offerId: string) => ({ action: "claim" as const, requestId: randomUUID(), offerId });
const confirm = (attemptId: string, cents = 3950) => ({
  action: "confirm" as const, attemptId, actualCostCents: cents, externalOrderRef: randomUUID(), evidenceRef: "DEMO-RECEIPT",
  eta: new Date(Date.now() + 3_600_000).toISOString(), attested: true as const,
});
const handover = () => ({
  requestId: randomUUID(), event: "HANDOVER" as const, summary: "隔离验收交付内容", instructions: "按照演示说明使用",
});

async function begin(fixture: Fixture, operatorId: string) {
  const { buyer, order, offer } = fixture;
  await simulateOrderPayment(buyer.id, order.id);
  const result = await updateProcurement(operatorId, order.id, claim(offer.id));
  return result.attemptId!;
}

it("requires trusted payment and lets one operator claim, preserving an unknown outcome until reconciled", async () => {
  const { buyer, order, offer } = await paymentFixture();
  const [ops, other, finance] = await Promise.all([actor(), actor(), actor("FINANCE")]);
  await expect(updateProcurement(ops.id, order.id, claim(offer.id))).rejects.toMatchObject({ status: 404 });
  await expect(recordDelivery(ops.id, order.id, handover())).rejects.toMatchObject({ status: 409 });
  await simulateOrderPayment(buyer.id, order.id);
  for (const viewer of [buyer, finance]) {
    await expect(updateProcurement(viewer.id, order.id, claim(offer.id))).rejects.toMatchObject({ status: 403 });
    await expect(recordDelivery(viewer.id, order.id, handover())).rejects.toMatchObject({ status: 403 });
  }
  const results = await Promise.allSettled([ops, other].map((viewer) => updateProcurement(viewer.id, order.id, claim(offer.id))));
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const attempt = await db.procurementAttempt.findFirstOrThrow({ where: { procurement: { orderId: order.id } } });
  const wrongActor = attempt.operatorId === ops.id ? other : ops;
  await expect(updateProcurement(wrongActor.id, order.id, confirm(attempt.id))).rejects.toMatchObject({ status: 403 });
  await updateProcurement(attempt.operatorId, order.id, { action: "unknown", attemptId: attempt.id, reason: "渠道结果待查" });
  await expect(updateProcurement(attempt.operatorId, order.id, claim(offer.id))).rejects.toMatchObject({ status: 409 });
  await updateProcurement(attempt.operatorId, order.id, {
    action: "failed", attemptId: attempt.id, reason: "已核查未发生成交", evidenceRef: "DEMO-NO-EXPENSE", attested: true,
  });
  expect(await updateProcurement(attempt.operatorId, order.id, claim(offer.id))).toMatchObject({ status: "PROCESSING" });
  expect(await db.procurementAttempt.count({ where: { procurement: { orderId: order.id } } })).toBe(2);
});

it("holds expensive or revoked supply and can choose a compliant alternative without changing the order", async () => {
  const placed = await paymentFixture();
  const { order, buyer, offer } = placed;
  const ops = await actor();
  await simulateOrderPayment(buyer.id, order.id);
  await db.supplierOffer.update({ where: { id: offer.id }, data: { costCents: 4500 } });
  expect(await updateProcurement(ops.id, order.id, claim(offer.id))).toMatchObject({ status: "ON_HOLD" });
  expect(await db.procurement.findUnique({ where: { orderId: order.id } })).toMatchObject({ holdReason: "COST_INCREASED" });
  await db.supplierOffer.update({ where: { id: offer.id }, data: { authorization: "REJECTED" } });
  expect(await updateProcurement(ops.id, order.id, claim(offer.id))).toMatchObject({ status: "ON_HOLD" });
  const foreign = await paymentFixture();
  expect(await updateProcurement(ops.id, order.id, claim(foreign.offer.id))).toMatchObject({ status: "ON_HOLD" });
  const alternative = await db.supplierOffer.create({ data: {
    skuId: placed.sku.id, supplierId: foreign.offer.supplierId, label: "合规替换方案", costCents: 3500, leadTime: "一日",
    authorization: "VERIFIED", authorizationRef: "DEMO-ALTERNATE", status: "CONFIRMED", validFrom: offer.validFrom, validUntil: offer.validUntil,
  } });
  const chosen = await updateProcurement(ops.id, order.id, claim(alternative.id));
  const result = confirm(chosen.attemptId!, 3500);
  const repeats = await Promise.all(Array.from({ length: 12 }, () => updateProcurement(ops.id, order.id, result)));
  expect(repeats.filter((entry) => !("replayed" in entry))).toHaveLength(1);
  expect(await db.orderItem.findUnique({ where: { orderId: order.id } })).toMatchObject({
    unitPriceCents: order.totalCents, supplierOfferId: offer.id, estimatedCostCents: 4000,
  });
  expect(await db.procurement.findUnique({ where: { orderId: order.id } })).toMatchObject({
    status: "PURCHASED", supplierOfferId: alternative.id, actualCostCents: null,
  });
  expect(await db.procurementAttempt.findUnique({ where: { id: chosen.attemptId } })).toMatchObject({
    plannedCostCents: 3500, actualCostCents: 3500, simulated: true,
  });
});

it("records a refund request during an active attempt and preserves spend without allowing delivery", async () => {
  const placed = await paymentFixture();
  const ops = await actor();
  const attemptId = await begin(placed, ops.id);
  const { buyer, order } = placed;
  const requests = await Promise.all(Array.from({ length: 4 }, () => requestRefundReview(buyer.id, order.id, { reason: "NOT_DELIVERED" })));
  expect(new Set(requests.map(({ id }) => id)).size).toBe(1);
  expect(await updateProcurement(ops.id, order.id, confirm(attemptId))).toMatchObject({ status: "ON_HOLD" });
  expect(await db.procurementAttempt.findUnique({ where: { id: attemptId } })).toMatchObject({
    status: "SPEND_EXCEPTION", actualCostCents: 3950,
  });
  await expect(recordDelivery(ops.id, order.id, handover())).rejects.toMatchObject({ status: 409 });
  await expect(updateProcurement(ops.id, order.id, claim(placed.offer.id))).rejects.toMatchObject({ status: 409 });
});

it("keeps credentials encrypted and scoped, preserves supplements and completes only by owner acceptance", async () => {
  const placed = await paymentFixture(20 * 60_000, "LICENSE");
  const { order, buyer } = placed;
  const [ops, other] = await Promise.all([actor(), actor("CUSTOMER")]);
  const attemptId = await begin(placed, ops.id);
  await updateProcurement(ops.id, order.id, confirm(attemptId));
  const code = "DEMO-ONLY-ACTIVATION-9BQ";
  const first = await recordDelivery(ops.id, order.id, { ...handover(), secretKind: "ACTIVATION_CODE", secret: code });
  const saved = await db.deliveryVersion.findUniqueOrThrow({ where: { id: first.id } });
  expect(saved.sealed).not.toContain(code);
  expect(JSON.stringify(await ownedFulfillment(buyer.id, order.id))).not.toMatch(/DEMO-ONLY-ACTIVATION|sealed|evidenceRef/);
  expect(await ownedFulfillment(other.id, order.id)).toBeNull();
  await expect(readDeliverySecret(other.id, order.id, first.id)).rejects.toMatchObject({ status: 404 });
  await expect(readDeliverySecret(ops.id, order.id, first.id)).rejects.toMatchObject({ status: 404 });
  expect(await readDeliverySecret(buyer.id, order.id, first.id)).toMatchObject({ value: code });
  const audit = await db.auditLog.findFirst({ where: { entityId: first.id, action: "READ_PROTECTED" } });
  expect(JSON.stringify(audit)).not.toContain(code);
  const next = await recordDelivery(ops.id, order.id, { ...handover(), event: "SUPPLEMENT", summary: "补充使用说明" });
  await expect(acceptDelivery(other.id, order.id, next.id)).rejects.toMatchObject({ status: 404 });
  await expect(acceptDelivery(buyer.id, order.id, first.id)).rejects.toMatchObject({ status: 409 });
  const repeats = await Promise.all(Array.from({ length: 8 }, () => acceptDelivery(buyer.id, order.id, next.id)));
  expect(repeats.filter((entry) => !("replayed" in entry))).toHaveLength(1);
  expect(await db.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: "COMPLETED" });
  expect(await db.deliveryVersion.count({ where: { deliveryId: saved.deliveryId } })).toBe(2);
  await recordDelivery(ops.id, order.id, { ...handover(), event: "SUPPLEMENT" });
  expect(await db.deliveryVersion.count({ where: { deliveryId: saved.deliveryId } })).toBe(3);
});

it("requires a confirmed recipient for physical procurement and distinguishes shipping from signature", async () => {
  const placed = await paymentFixture(20 * 60_000, "PHYSICAL");
  const { order, buyer, offer } = placed;
  const [ops, bystander] = await Promise.all([actor(), actor()]);
  await simulateOrderPayment(buyer.id, order.id);
  await expect(updateProcurement(ops.id, order.id, claim(offer.id))).rejects.toMatchObject({ status: 409 });
  await saveRecipient(buyer.id, order.id, { name: "演示收货人", phone: "13000000000", address: "隔离验收地址", confirmed: true });
  const intent = await updateProcurement(ops.id, order.id, claim(offer.id));
  await expect(readRecipient(bystander.id, order.id)).rejects.toMatchObject({ status: 404 });
  expect(await readRecipient(ops.id, order.id)).toMatchObject({ name: "演示收货人" });
  expect(JSON.stringify(await ownedFulfillment(buyer.id, order.id))).not.toContain("13000000000");
  await updateProcurement(ops.id, order.id, confirm(intent.attemptId!));
  const shipped = await recordDelivery(ops.id, order.id, {
    ...handover(), event: "SHIPPED", carrier: "演示物流", trackingRef: "DEMO-TRACKING",
  });
  await expect(acceptDelivery(buyer.id, order.id, shipped.id)).rejects.toMatchObject({ status: 409 });
  const signed = await recordDelivery(ops.id, order.id, { ...handover(), event: "SIGNED", evidenceRef: "DEMO-SIGNATURE" });
  await expect(readRecipient(ops.id, order.id)).rejects.toMatchObject({ status: 404 });
  await expect(acceptDelivery(buyer.id, order.id, signed.id)).resolves.toMatchObject({ accepted: true });
});

it("supports project milestones and fully licensed self-fulfillment without a procurement expense", async () => {
  const placed = await paymentFixture(20 * 60_000, "CUSTOM_PROJECT");
  const { order, buyer, offer } = placed;
  const ops = await actor();
  await db.supplierOffer.update({ where: { id: offer.id }, data: { selfFulfilled: true } });
  const attemptId = await begin(placed, ops.id);
  await updateProcurement(ops.id, order.id, {
    action: "confirm", attemptId, evidenceRef: "DEMO-SELF-SERVICE", eta: new Date().toISOString(), attested: true,
  });
  const milestone = await recordDelivery(ops.id, order.id, { ...handover(), event: "MILESTONE" });
  await expect(acceptDelivery(buyer.id, order.id, milestone.id)).rejects.toMatchObject({ status: 409 });
  const delivery = await recordDelivery(ops.id, order.id, handover());
  await acceptDelivery(buyer.id, order.id, delivery.id);
  expect(await db.procurementAttempt.findUnique({ where: { id: attemptId } })).toMatchObject({
    selfFulfilled: true, actualCostCents: null, status: "PURCHASED",
  });
});

it("appends late and additional expenses without reopening resolved procurement attempts", async () => {
  const placed = await paymentFixture();
  const ops = await actor();
  const attemptId = await begin(placed, ops.id);
  await updateProcurement(ops.id, placed.order.id, {
    action: "failed", attemptId, reason: "渠道最初确认无支出", evidenceRef: "DEMO-FAILED", attested: true,
  });
  const expense = { action: "expense" as const, attemptId, actualCostCents: 200, externalOrderRef: randomUUID(),
    evidenceRef: "DEMO-LATE-EXPENSE", attested: true as const };
  const results = await Promise.all(Array.from({ length: 7 }, () => updateProcurement(ops.id, placed.order.id, expense)));
  expect(results.filter((value) => !("replayed" in value))).toHaveLength(1);
  expect(await db.procurementSpend.findMany({ where: { attemptId } })).toMatchObject([{ exception: true, simulated: true, amountCents: 200 }]);
  expect(await db.procurementAttempt.findUnique({ where: { id: attemptId } })).toMatchObject({ status: "FAILED", actualCostCents: null });
  await expect(updateProcurement(ops.id, placed.order.id, claim(placed.offer.id))).rejects.toMatchObject({ status: 409 });
});
