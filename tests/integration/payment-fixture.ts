import type { DeliveryKind } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { readCheckout } from "@/server/orders/checkout";
import { submitOrder } from "@/server/orders/write";

export async function paymentFixture(lifetime = 20 * 60_000, deliveryKind: DeliveryKind = "DIGITAL") {
  const tag = `payment-${randomUUID().slice(0, 13)}`;
  const buyer = await db.user.create({ data: { name: "支付验收客户", email: `${tag}@example.test` } });
  const category = await db.category.create({ data: { status: "ACTIVE", name: "支付测试分类", slug: tag } });
  const product = await db.product.create({ data: {
    categoryId: category.id, slug: `${tag}-product`, name: "隔离验收商品", status: "ACTIVE",
    summary: "测试摘要", description: "本地测试", audience: "测试", scenes: [], detailMedia: [],
  } });
  const sku = await db.sku.create({ data: {
    productId: product.id, code: "one", name: "测试规格", description: "测试说明", audience: "测试", scenes: [],
    status: "ACTIVE", priceMode: "FIXED", priceCents: 12000, billingKind: "ONE_TIME", billingLabel: "套",
    deliveryKind, delivery: "交付说明", timing: "一个工作日", limits: "限本地测试",
    refundPolicyVersion: "V1", support: "测试条款", saleEnabled: true, minMarginBps: 1500,
    authorization: "VERIFIED", authorizationRef: "SKU-FIXTURE",
  } });
  const supplier = await db.supplier.create({ data: { name: "验收供应商", code: `${tag}-supplier`, status: "ACTIVE" } });
  const offer = await db.supplierOffer.create({ data: {
    skuId: sku.id, supplierId: supplier.id, label: "本地验收供货", costCents: 4000,
    authorization: "VERIFIED", authorizationRef: "OFFER-FIXTURE", status: "CONFIRMED", leadTime: "当日",
    validFrom: new Date(Date.now() - 60_000), validUntil: new Date(Date.now() + lifetime),
  } });
  const quote = await readCheckout(buyer.id, sku.id);
  const { id } = await submitOrder(buyer.id, { skuId: sku.id, requestId: randomUUID(), confirmation: quote.confirmation, accepted: true });
  const order = await db.order.findUniqueOrThrow({ where: { id } });
  return { tag, buyer, order, product, sku, offer };
}
