import { createHmac, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { authConfig } from "@/lib/auth/config";
import { HttpError } from "@/lib/http";
import { db } from "@/lib/db";
import { publicCategoryIds } from "@/server/catalog/categories";
import { eligibleOffer, skuEligibilitySelect, offerEligibilitySelect } from "@/server/catalog/eligibility";
import { env } from "@/lib/env";
import { checkoutOpen } from "./policy";

export const orderLifetime = 30 * 60 * 1000;

const checkoutSelect = {
  ...skuEligibilitySelect,
  id: true, code: true, name: true, billingKind: true, billingLabel: true, deliveryKind: true,
  delivery: true, timing: true, limits: true, support: true,
  product: { select: { slug: true, name: true, categoryId: true, status: true, isDemo: true, isPrivate: true } },
  offers: {
    where: { status: "CONFIRMED" },
    orderBy: [{ costCents: "asc" }, { id: "asc" }],
    select: {
      ...offerEligibilitySelect, id: true, label: true,
      supplier: { select: { ...offerEligibilitySelect.supplier.select, name: true } },
    },
  },
} satisfies Prisma.SkuSelect;

export function assertCheckoutOpen() {
  if (!checkoutOpen) throw new HttpError(403, "当前没有正式支付渠道，暂不可在线下单。");
}

export async function assertActiveBuyer(tx: Prisma.TransactionClient, buyerId: string) {
  if (!await tx.user.findUnique({ where: { id: buyerId, status: "ACTIVE" }, select: { id: true } })) {
    throw new HttpError(403, "当前账号不可操作订单。");
  }
}

export async function loadCheckoutCandidate(tx: Prisma.TransactionClient, skuId: string) {
  const sku = await tx.sku.findUnique({ where: { id: skuId }, select: checkoutSelect });
  if (sku?.product.isPrivate) throw new HttpError(404, "规格不存在。");
  const categories = await tx.category.findMany({ select: { id: true, parentId: true, status: true, isDemo: true } });
  const now = new Date();
  const unavailable = () => new HttpError(409, "所选规格暂不可结账，请查看商品详情或询价。");
  const development = env.NODE_ENV !== "production";
  if (!sku || sku.product.status !== "ACTIVE" || (!development && sku.product.isDemo) ||
      !publicCategoryIds(categories, development).has(sku.product.categoryId) ||
      sku.priceCents === null || !sku.support.trim() || !sku.delivery.trim() || !sku.timing.trim() ||
      !sku.limits.trim() || !sku.billingLabel.trim()) throw unavailable();

  const offer = eligibleOffer(sku, sku.offers, now, development && sku.product.isDemo);
  if (!offer || offer.costCents === null || !offer.validUntil) throw unavailable();

  return {
    now,
    expiresAt: new Date(Math.min(now.getTime() + orderLifetime, offer.validUntil.getTime())),
    demo: sku.product.isDemo,
    customer: {
      skuId: sku.id,
      productSlug: sku.product.slug, productName: sku.product.name, skuCode: sku.code, skuName: sku.name,
      currency: sku.currency, unitPriceCents: sku.priceCents, quantity: 1,
      billingKind: sku.billingKind, billingLabel: sku.billingLabel,
      deliveryKind: sku.deliveryKind, delivery: sku.delivery, timing: sku.timing, limits: sku.limits,
      refundTerms: sku.support, refundPolicyVersion: sku.refundPolicyVersion,
    },
    supply: {
      supplierOfferId: offer.id, supplierName: offer.supplier.name, supplierOfferLabel: offer.label,
      estimatedCostCents: offer.costCents, supplyLeadTime: offer.leadTime, supplyValidUntil: offer.validUntil,
    },
  };
}

export type CheckoutCandidate = Awaited<ReturnType<typeof loadCheckoutCandidate>>;
export function confirmationFor(buyerId: string, customer: CheckoutCandidate["customer"]) {
  return createHmac("sha256", authConfig.secret)
    .update("ai-market.checkout.v1\0").update(JSON.stringify([buyerId, customer])).digest("hex");
}

export function confirmationMatches(actual: string, expected: string) {
  if (!/^[a-f0-9]{64}$/.test(actual)) return false;
  return timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(expected, "hex"));
}

export async function readCheckout(buyerId: string, skuId: string) {
  assertCheckoutOpen();
  return db.$transaction(async (tx) => {
    await assertActiveBuyer(tx, buyerId);
    const { customer, demo } = await loadCheckoutCandidate(tx, skuId);
    return { customer, demo, confirmation: confirmationFor(buyerId, customer) };
  }, { isolationLevel: "RepeatableRead" });
}
