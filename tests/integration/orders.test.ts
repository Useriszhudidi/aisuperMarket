import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { readCheckout } from "@/server/orders/checkout";
import { findOwnedOrder, findStaffOrder, listOrders } from "@/server/orders/read";
import { cancelOrder, submitOrder } from "@/server/orders/write";

const prefix = `orders-${randomUUID().slice(0, 8)}`;
let buyer: string;
let other: string;

async function fixture(label: string) {
  const parent = await db.category.create({ data: { status: "ACTIVE", slug: `${prefix}-${label}`, name: "验收一级" } });
  const category = await db.category.create({ data: { status: "ACTIVE", parentId: parent.id, slug: `${parent.slug}-child`, name: "验收分类" } });
  const product = await db.product.create({ data: {
    categoryId: category.id, slug: `${parent.slug}-product`, name: "结账测试商品", status: "ACTIVE",
    summary: "验收摘要", description: "验收介绍", audience: "测试", scenes: [], detailMedia: [],
  } });
  const sku = await db.sku.create({ data: {
    productId: product.id, code: "one", name: "测试规格", description: "测试规格", audience: "测试", scenes: [],
    status: "ACTIVE", priceMode: "FIXED", priceCents: 10000, billingKind: "ONE_TIME", billingLabel: "套",
    deliveryKind: "DIGITAL", delivery: "独立的交付说明", timing: "一个工作日",
    limits: "单人使用", refundPolicyVersion: "TERM-1", support: "退款条款原文",
    saleEnabled: true, minMarginBps: 1500, authorization: "VERIFIED", authorizationRef: "PRIVATE-SKU-REF",
  } });
  const supplier = await db.supplier.create({ data: { code: `${parent.slug}-vendor`, name: "内部供应商", status: "ACTIVE" } });
  const validFrom = new Date(Date.now() - 60_000);
  const validUntil = new Date(Date.now() + 15 * 60_000);
  const offer = await db.supplierOffer.create({ data: {
    skuId: sku.id, supplierId: supplier.id, label: "内部方案", costCents: 3700, authorization: "VERIFIED",
    authorizationRef: "PRIVATE-OFFER-REF", status: "CONFIRMED", leadTime: "当日", validFrom, validUntil,
  } });
  return { parent, product, sku, offer, supplier, validUntil };
}

function intent(skuId: string, confirmation: string, requestId = randomUUID()) {
  return { skuId, requestId, confirmation, accepted: true as const };
}

describe("04A checkout on PostgreSQL", () => {
  beforeAll(async () => {
    const [first, second] = await Promise.all([
      db.user.create({ data: { name: "订单客户甲", email: `${prefix}-first@example.test` } }),
      db.user.create({ data: { name: "订单客户乙", email: `${prefix}-second@example.test` } }),
    ]);
    buyer = first.id;
    other = second.id;
  });
  afterAll(async () => { await db.$disconnect(); });

  it("serializes concurrent retries, retains immutable snapshots and scopes customer reads", async () => {
    const { product, sku, offer, supplier, validUntil } = await fixture("retry");
    const quote = await readCheckout(buyer, sku.id);
    expect(JSON.stringify(quote)).not.toMatch(/:3700(?:[,}]|$)|PRIVATE-|内部供应商|supplierOfferId|estimatedCostCents/);
    const input = intent(sku.id, quote.confirmation);
    const results = await Promise.all(Array.from({ length: 8 }, () => submitOrder(buyer, input)));
    expect(new Set(results.map(({ id }) => id)).size).toBe(1);
    expect(results.filter(({ replayed }) => !replayed)).toHaveLength(1);
    const id = results[0].id;
    const order = await db.order.findUniqueOrThrow({ where: { id }, include: { item: true, procurement: true, payments: true } });
    expect(order).toMatchObject({
      totalCents: 10000, expiresAt: validUntil, status: "OPEN", payments: [], procurement: null,
      item: { quantity: 1, unitPriceCents: 10000, estimatedCostCents: 3700, supplierOfferId: offer.id, refundPolicyVersion: "TERM-1" },
    });
    expect(await db.auditLog.count({ where: { entity: "orders", entityId: id, action: "CREATE" } })).toBe(1);

    await db.product.update({ where: { id: product.id }, data: { name: "改名后的商品", status: "PAUSED" } });
    await db.sku.update({ where: { id: sku.id }, data: { name: "新版规格", priceCents: 15000, support: "新条款", refundPolicyVersion: "TERM-2" } });
    await db.supplier.update({ where: { id: supplier.id }, data: { name: "更新后的供应商" } });
    await db.supplierOffer.update({ where: { id: offer.id }, data: { costCents: 6100, label: "更新后的方案" } });

    expect((await submitOrder(buyer, input)).id).toBe(id);
    await expect(submitOrder(buyer, { ...input, skuId: "different" })).rejects.toMatchObject({ status: 409 });
    const own = await findOwnedOrder(buyer, id);
    expect(own?.item).toMatchObject({ productName: "结账测试商品", skuName: "测试规格", refundTerms: "退款条款原文" });
    expect(JSON.stringify(own)).not.toMatch(/:3700(?:[,}]|$)|内部方案|内部供应商|confirmationDigest|estimatedCostCents/);
    expect((await findStaffOrder(id))?.item).toMatchObject({ estimatedCostCents: 3700, supplierName: "内部供应商", supplierOfferLabel: "内部方案" });
    expect(await findOwnedOrder(other, id)).toBeNull();
    expect((await listOrders({ buyerId: other }, { q: order.number })).total).toBe(0);
    await expect(cancelOrder(other, id)).rejects.toMatchObject({ status: 404 });
    await expect(db.orderItem.update({ where: { orderId: id }, data: { refundTerms: "改写历史" } })).rejects.toThrow();
    await expect(db.order.update({ where: { id }, data: { totalCents: 1 } })).rejects.toThrow();
  });

  it("rejects stale confirmation on either price or terms and checks active ownership", async () => {
    const { sku } = await fixture("confirmation");
    const original = await readCheckout(buyer, sku.id);
    await expect(submitOrder(other, intent(sku.id, original.confirmation))).rejects.toMatchObject({ status: 409 });
    await db.sku.update({ where: { id: sku.id }, data: { priceCents: 12500 } });
    await expect(submitOrder(buyer, intent(sku.id, original.confirmation))).rejects.toThrow("价格或条款已变化");
    const afterPrice = await readCheckout(buyer, sku.id);
    await db.sku.update({ where: { id: sku.id }, data: { support: "即使版本号未改，实际条款也需要重新确认" } });
    await expect(submitOrder(buyer, intent(sku.id, afterPrice.confirmation))).rejects.toThrow("价格或条款已变化");
    const updated = await readCheckout(buyer, sku.id);
    const { id } = await submitOrder(buyer, intent(sku.id, updated.confirmation));
    expect((await findOwnedOrder(buyer, id))?.totalCents).toBe(12500);
    const temporary = await db.user.create({ data: { name: "停用验证", email: `${prefix}-disabled@example.test` } });
    const quote = await readCheckout(temporary.id, sku.id);
    await db.user.update({ where: { id: temporary.id }, data: { status: "DISABLED" } });
    await expect(submitOrder(temporary.id, intent(sku.id, quote.confirmation))).rejects.toMatchObject({ status: 403 });
  });

  it("revalidates the hierarchy, supply validity, authorization, margin, and quote mode at submit", async () => {
    const { parent, product, sku, offer } = await fixture("eligibility");
    const quote = await readCheckout(buyer, sku.id);
    const input = intent(sku.id, quote.confirmation);
    const rejects = async () => { await expect(submitOrder(buyer, input)).rejects.toMatchObject({ status: 409 }); };
    await db.category.update({ where: { id: parent.id }, data: { status: "PAUSED" } });
    await rejects();
    await db.category.update({ where: { id: parent.id }, data: { status: "ACTIVE" } });
    await db.product.update({ where: { id: product.id }, data: { status: "PAUSED" } });
    await rejects();
    await db.product.update({ where: { id: product.id }, data: { status: "ACTIVE" } });
    await db.supplierOffer.update({ where: { id: offer.id }, data: { validUntil: new Date(Date.now() - 1_000) } });
    await rejects();
    await db.supplierOffer.update({ where: { id: offer.id }, data: { validUntil: offer.validUntil, authorization: "REJECTED" } });
    await rejects();
    await db.supplierOffer.update({ where: { id: offer.id }, data: { authorization: "VERIFIED", costCents: 8501 } });
    await rejects();
    await db.supplierOffer.update({ where: { id: offer.id }, data: { costCents: 8500 } });
    await db.sku.update({ where: { id: sku.id }, data: { authorization: "PENDING", saleEnabled: false } });
    await rejects();
    await db.sku.update({ where: { id: sku.id }, data: { priceMode: "QUOTE", priceCents: null } });
    await rejects();
    expect(await db.order.count({ where: { item: { skuId: sku.id } } })).toBe(0);
  });

  it("blocks cancellation during pending verification and prevents unpaid procurement in PostgreSQL", async () => {
    const { sku, offer } = await fixture("cancel");
    const quote = await readCheckout(buyer, sku.id);
    const { id } = await submitOrder(buyer, intent(sku.id, quote.confirmation));
    const payment = await db.payment.create({ data: { orderId: id, provider: "isolated-test", status: "PENDING" } });
    await expect(cancelOrder(buyer, id)).rejects.toMatchObject({ status: 409 });
    await expect(db.order.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: "CUSTOMER" } })).rejects.toThrow();
    await expect(db.procurement.create({ data: { orderId: id, paymentId: payment.id, supplierOfferId: offer.id } })).rejects.toThrow();
    await expect(db.payment.update({
      where: { id: payment.id }, data: { status: "SUCCEEDED", receivedCents: 1, verifiedAt: new Date(), externalRef: "fixture-wrong-amount" },
    })).rejects.toThrow();
    expect(await db.procurement.count({ where: { orderId: id } })).toBe(0);

    await db.payment.update({ where: { id: payment.id }, data: { status: "CLOSED" } });
    await expect(cancelOrder(buyer, id)).resolves.toEqual({ id });
    await expect(cancelOrder(buyer, id)).resolves.toEqual({ id });
    await expect(db.payment.create({ data: { orderId: id, provider: "isolated-test", status: "PENDING" } })).rejects.toThrow();
    expect(await db.auditLog.count({ where: { entity: "orders", entityId: id, action: "CANCEL" } })).toBe(1);
    expect((await listOrders({ buyerId: buyer }, { status: "CANCELLED" })).rows.map((row) => row.id)).toContain(id);
  });
});
