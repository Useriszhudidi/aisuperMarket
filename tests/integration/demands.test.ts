import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { afterAll, expect, it } from "vitest";
import { db } from "@/lib/db";
import { acceptQuoteInput, customerDemandInput } from "@/lib/demands/contract";
import { readPublicCatalog } from "@/server/catalog/public";
import { createQuoteDraft, publishQuote, acceptQuote, rejectQuote } from "@/server/demands/quotes";
import { customerDemand, listDemands, listQuotes, ownedQuote } from "@/server/demands/read";
import { createDemand, changeDemand, createManualDemand } from "@/server/demands/write";
import { readCheckout } from "@/server/orders/checkout";
import { simulateOrderPayment } from "@/server/payments/settlement";
import { updateProcurement } from "@/server/fulfillment/procurement";
import { recordDelivery, acceptDelivery } from "@/server/fulfillment/delivery";
import { requestRefundReview } from "@/server/aftercare/support";
import { decideRefund, executeRefund } from "@/server/aftercare/refunds";
import { quoteDraft, quoteSupply, quoteUser } from "./quote-fixture";

afterAll(async () => { await db.$disconnect(); });

function terms(description = "演示团队需要一套知识库实施方案") {
  return { requestId: randomUUID(), description, scenario: "automation", budgetMinCents: 15_000, budgetCents: 25_000,
    deliveryRequirements: "交付配置与可验收的演示文档", confirmed: true } as const;
}

async function matching() {
  const [buyer, ops, supply] = await Promise.all([quoteUser("CUSTOMER"), quoteUser("OPS"), quoteSupply()]);
  const { id } = await createDemand(buyer.id, { ...terms(), source: "INQUIRY", inquirySkuId: supply.sku.id });
  await changeDemand(ops.id, id, { action: "claim" }, true);
  await changeDemand(ops.id, id, { action: "match", offerId: supply.offer.id }, true);
  return { id, buyer, ops, ...supply };
}
type Matching = Awaited<ReturnType<typeof matching>>;
async function issue(fixture: Matching, input = quoteDraft()) {
  const draft = await createQuoteDraft(fixture.ops.id, fixture.id, input);
  await publishQuote(fixture.ops.id, draft.id);
  const persisted = await db.quoteVersion.findUniqueOrThrow({ where: { id: draft.id }, include: { privateSku: { include: { product: true } } } });
  const view = await ownedQuote(fixture.buyer.id, draft.id);
  expect(view?.confirmation).toMatch(/^[a-f0-9]{64}$/);
  return { ...persisted, confirmation: view!.confirmation! };
}
const acceptance = (confirmation: string) => ({ confirmation, accepted: true } as const);

it("persists the demand sources and keeps manual lead confirmation and internal data private", async () => {
  const [buyer, other, ops, finance] = await Promise.all([quoteUser("CUSTOMER"), quoteUser("CUSTOMER"), quoteUser("OPS"), quoteUser("FINANCE")]);
  const demo = await quoteSupply();
  for (const source of ["PERSONAL", "ENTERPRISE", "GUIDE", "INQUIRY"] as const) {
    const input = customerDemandInput.parse({ ...terms(), source, inquirySkuId: source === "INQUIRY" ? demo.sku.id : undefined });
    const first = await createDemand(buyer.id, input);
    expect(await createDemand(buyer.id, input)).toEqual(first);
    expect(await customerDemand(other.id, first.id)).toBeNull();
    expect(await customerDemand(buyer.id, first.id)).toMatchObject({ source, budgetMinCents: 15_000 });
    await expect(changeDemand(other.id, first.id, { action: "supplement", note: "其他客户提交的内容" }, false)).rejects.toMatchObject({ status: 404 });
    await expect(changeDemand(finance.id, first.id, { action: "claim" }, true)).rejects.toMatchObject({ status: 403 });
  }
  const { id } = await createManualDemand(ops.id, { ...terms(), legalRef: "INTERNAL-CONSENT-REF", attested: true });
  await changeDemand(ops.id, id, { action: "claim" }, true);
  await changeDemand(ops.id, id, { action: "bind", buyerId: buyer.id }, true);
  await changeDemand(ops.id, id, { action: "followup", note: "INTERNAL-TRACKING-NOTE" }, true);
  await changeDemand(ops.id, id, { action: "match", offerId: demo.offer.id }, true);
  await expect(createQuoteDraft(ops.id, id, quoteDraft())).rejects.toMatchObject({ status: 409 });
  await expect(changeDemand(ops.id, id, { action: "confirm" }, true)).rejects.toMatchObject({ status: 403 });
  await changeDemand(buyer.id, id, { action: "confirm" }, false);
  await changeDemand(buyer.id, id, { action: "supplement", note: "追加数据验收说明。" }, false);
  expect((await listDemands({ source: "MANUAL" }, buyer.id)).total).toBe(1);
  const detail = JSON.stringify(await customerDemand(buyer.id, id));
  expect(detail).toContain("追加数据验收说明");
  expect(detail).not.toMatch(/INTERNAL|matchedOffer|estimatedCost|actorId/);
});

it("enforces private visibility, immutable terms, version retirement and physical quote expiry", async () => {
  const fixture = await matching();
  const other = await quoteUser("CUSTOMER");
  const old = await issue(fixture);
  expect(await ownedQuote(other.id, old.id)).toBeNull();
  await expect(acceptQuote(other.id, old.id, acceptance(old.confirmation))).rejects.toMatchObject({ status: 404 });
  await expect(readCheckout(fixture.buyer.id, old.privateSkuId!)).rejects.toMatchObject({ status: 404 });
  await expect(createDemand(fixture.buyer.id, { ...terms(), source: "INQUIRY", inquirySkuId: old.privateSkuId! })).rejects.toMatchObject({ status: 404 });
  expect((await readPublicCatalog(db, true, { slug: old.privateSku!.product.slug })).products).toEqual([]);
  expect(JSON.stringify(await readPublicCatalog(db, true))).not.toContain(old.title);
  expect(JSON.stringify(await ownedQuote(fixture.buyer.id, old.id))).not.toMatch(/cost|supplier|privateSku|DEMO-QUOTE/i);
  expect(acceptQuoteInput.safeParse({ ...acceptance(old.confirmation), amountCents: 1 }).success).toBe(false);
  await expect(acceptQuote(fixture.buyer.id, old.id, acceptance("0".repeat(64)))).rejects.toMatchObject({ status: 409 });
  await expect(db.quoteVersion.update({ where: { id: old.id }, data: { amountCents: 1 } })).rejects.toThrow();
  await expect(db.sku.update({ where: { id: old.privateSkuId! }, data: { saleEnabled: true } })).rejects.toThrow();

  const replacement = await issue(fixture);
  await expect(acceptQuote(fixture.buyer.id, old.id, acceptance(old.confirmation))).rejects.toMatchObject({ status: 409 });
  await rejectQuote(fixture.buyer.id, replacement.id);
  expect((await ownedQuote(fixture.buyer.id, replacement.id))?.status).toBe("REJECTED");

  const short = await issue(fixture, quoteDraft({ expiresAt: new Date(Date.now() + 1000).toISOString() }));
  await delay(1050);
  expect((await ownedQuote(fixture.buyer.id, short.id))?.status).toBe("EXPIRED");
  expect((await listQuotes({ status: "EXPIRED", q: short.id })).total).toBe(1);
  await expect(acceptQuote(fixture.buyer.id, short.id, acceptance(short.confirmation))).rejects.toMatchObject({ status: 409 });
  expect(await db.order.count({ where: { quoteVersionId: { in: [old.id, replacement.id, short.id] } } })).toBe(0);
});

it("rechecks supply duration, authorization, cost ceiling and margin at send and acceptance", async () => {
  const fixture = await matching();
  const low = await createQuoteDraft(fixture.ops.id, fixture.id, quoteDraft({ amountCents: 13_000 }));
  await expect(publishQuote(fixture.ops.id, low.id)).rejects.toMatchObject({ status: 409 });
  const issued = await issue(fixture);
  const tryAccept = () => acceptQuote(fixture.buyer.id, issued.id, acceptance(issued.confirmation));
  await db.supplierOffer.update({ where: { id: fixture.offer.id }, data: { validUntil: new Date(Date.now() - 20_000) } });
  await expect(tryAccept()).rejects.toMatchObject({ status: 409 });
  await db.supplierOffer.update({ where: { id: fixture.offer.id }, data: { validUntil: fixture.offer.validUntil, authorization: "REJECTED" } });
  await expect(tryAccept()).rejects.toMatchObject({ status: 409 });
  await db.supplierOffer.update({ where: { id: fixture.offer.id }, data: { authorization: "VERIFIED", costCents: 13_000 } });
  await expect(tryAccept()).rejects.toMatchObject({ status: 409 });
  await db.supplierOffer.update({ where: { id: fixture.offer.id }, data: { costCents: 12_000 } });
  await db.sku.update({ where: { id: fixture.sku.id }, data: { minMarginBps: 4500 } });
  await expect(tryAccept()).rejects.toMatchObject({ status: 409 });
  expect(await db.order.count({ where: { quoteVersionId: issued.id } })).toBe(0);
});

it("concurrently generates one order with protected terms, then reuses settlement, purchase, delivery, acceptance and refund", async () => {
  const fixture = await matching();
  const finance = await quoteUser("FINANCE");
  const version = await issue(fixture);
  const accept = () => acceptQuote(fixture.buyer.id, version.id, acceptance(version.confirmation));
  const orders = await Promise.all(Array.from({ length: 8 }, accept));
  expect(new Set(orders.map(({ id }) => id)).size).toBe(1);
  const { id } = orders[0];
  const order = await db.order.findUniqueOrThrow({ where: { id }, include: { item: true } });
  expect(order).toMatchObject({ quoteVersionId: version.id, totalCents: version.amountCents, item: {
    skuId: version.privateSkuId, supplierOfferId: fixture.offer.id, estimatedCostCents: version.estimatedCostCents,
    delivery: version.scope, acceptanceCriteria: version.acceptanceCriteria, refundPolicyVersion: version.refundPolicyVersion,
  } });
  expect(+order.expiresAt).toBeLessThanOrEqual(+version.expiresAt);
  expect(+order.expiresAt).toBeLessThanOrEqual(+fixture.offer.validUntil!);
  expect(await db.procurement.count({ where: { orderId: id } })).toBe(0);
  await expect(createQuoteDraft(fixture.ops.id, fixture.id, quoteDraft())).rejects.toMatchObject({ status: 409 });
  await Promise.all(Array.from({ length: 3 }, () => simulateOrderPayment(fixture.buyer.id, id)));
  const procurement = await db.procurement.findUniqueOrThrow({ where: { orderId: id } });
  expect(procurement).toMatchObject({ status: "PENDING", supplierOfferId: fixture.offer.id });
  const claim = await updateProcurement(fixture.ops.id, id, { action: "claim", offerId: fixture.offer.id, requestId: randomUUID() });
  expect(claim).toMatchObject({ status: "PROCESSING" });
  await updateProcurement(fixture.ops.id, id, { action: "confirm", attemptId: claim.attemptId!, externalOrderRef: "DEMO-06B-PROCUREMENT",
    evidenceRef: "DEMO-06B-PROCUREMENT", actualCostCents: 11_000, eta: new Date().toISOString(), attested: true });
  const delivery = await recordDelivery(fixture.ops.id, id, { requestId: randomUUID(), event: "HANDOVER", summary: "隔离定制方案已交付", instructions: "请验证五条检索用例。" });
  await acceptDelivery(fixture.buyer.id, id, delivery.id);
  expect(await db.order.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "COMPLETED" });
  const refund = await requestRefundReview(fixture.buyer.id, id, { reason: "QUALITY", requestKey: randomUUID() });
  await decideRefund(finance.id, refund.id, { action: "approve", note: "隔离演示退款审批" });
  await executeRefund(finance.id, refund.id, randomUUID());
  expect(await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).toMatchObject({ status: "SUCCEEDED", amountCents: 20_000, simulated: true });
  expect(await db.procurement.count({ where: { orderId: id } })).toBe(1);
  expect(await db.orderItem.findUniqueOrThrow({ where: { orderId: id } })).toEqual(order.item);
});
