import type { DeliveryKind, Prisma, ProcurementHoldReason } from "@prisma/client";
import { env } from "@/lib/env";
import { publicCategoryIds } from "@/server/catalog/categories";
import { eligibleOffer, offerEligibilitySelect, skuEligibilitySelect } from "@/server/catalog/eligibility";

type Sale = { skuId: string; supplierOfferId: string; unitPriceCents: number; estimatedCostCents: number };
type OfferResult = { reason: ProcurementHoldReason } | { offer: {
  id: string; label: string; costCents: number; validUntil: Date; leadTime: string; selfFulfilled: boolean; supplier: { id: string; name: string };
  source: { id: string; categoryId: string; isDemo: boolean; deliveryKind: DeliveryKind };
} };

export async function procurementHold(tx: Prisma.TransactionClient, item: Sale, now: Date) {
  const result = await checkProcurementOffer(tx, item, now);
  return "reason" in result ? result.reason : null;
}

export async function checkProcurementOffer(tx: Prisma.TransactionClient, item: Sale, now: Date,
  includeDemo = env.NODE_ENV !== "production", actualCost?: number, quoteSource = false): Promise<OfferResult> {
  // Keep the observed SKU, supplier and offer unchanged until the payment/queue transaction commits.
  const locked = await tx.$queryRaw<{ categoryId: string; sourceId: string; privateSku: boolean; expectedKind: string }[]>`
    SELECT p."categoryId", source.id AS "sourceId", (sku."sourceSkuId" IS NOT NULL) AS "privateSku", sku."deliveryKind"::text AS "expectedKind"
    FROM "Sku" sku
    JOIN "Sku" source ON source.id = COALESCE(sku."sourceSkuId", sku.id)
    JOIN "Product" p ON p.id = source."productId" AND NOT p."isPrivate"
    JOIN "SupplierOffer" offer ON offer."skuId" = source.id AND offer.id = ${item.supplierOfferId}
    JOIN "Supplier" supplier ON supplier.id = offer."supplierId"
    WHERE sku.id = ${item.skuId} FOR SHARE OF sku, source, p, offer, supplier
  `;
  if (!locked.length) return { reason: "OFFER_UNAVAILABLE" };
  const sku = await tx.sku.findUnique({ where: { id: locked[0].sourceId }, select: {
    ...skuEligibilitySelect, id: true, deliveryKind: true,
    product: { select: { status: true, categoryId: true, isDemo: true } },
    offers: { where: { id: item.supplierOfferId }, select: { ...offerEligibilitySelect, id: true, label: true, selfFulfilled: true,
      supplier: { select: { ...offerEligibilitySelect.supplier.select, id: true, name: true } } } },
  } });
  if (!sku || sku.deliveryKind !== locked[0].expectedKind || sku.product.status !== "ACTIVE" || (!includeDemo && sku.product.isDemo)) return { reason: "OFFER_UNAVAILABLE" };

  const categories = await tx.$queryRaw<{ id: string; parentId: string | null; status: string; isDemo: boolean }[]>`
    WITH RECURSIVE ancestry AS (
      SELECT id, "parentId" FROM "Category" WHERE id = ${locked[0].categoryId}
      UNION
      SELECT p.id, p."parentId" FROM "Category" p JOIN ancestry a ON p.id = a."parentId"
    )
    SELECT c.id, c."parentId", c.status::text, c."isDemo"
    FROM "Category" c JOIN ancestry a ON a.id = c.id FOR SHARE OF c
  `;
  if (!publicCategoryIds(categories, includeDemo).has(sku.product.categoryId)) return { reason: "OFFER_UNAVAILABLE" };
  const quoted = quoteSource || locked[0].privateSku;
  const priced = { ...sku, priceCents: item.unitPriceCents,
    ...(quoted && sku.priceMode === "QUOTE" ? { priceMode: "FIXED" as const, saleEnabled: true, minMarginBps: sku.minMarginBps ?? 1_000 } : {}) };
  const checkedAt = new Date(Math.max(now.getTime(), Date.now()));
  const offer = eligibleOffer(priced, sku.offers, checkedAt, includeDemo && sku.product.isDemo);
  if (!offer || offer.costCents === null || !offer.validUntil) return { reason: "OFFER_UNAVAILABLE" };
  if (offer.costCents > item.estimatedCostCents || (actualCost !== undefined && actualCost > item.estimatedCostCents)) {
    return { reason: "COST_INCREASED" };
  }
  if (actualCost !== undefined && !eligibleOffer(priced,
    [{ ...offer, costCents: actualCost }], checkedAt, includeDemo && sku.product.isDemo)) return { reason: "OFFER_UNAVAILABLE" };
  return { offer: {
    ...offer, costCents: offer.costCents, validUntil: offer.validUntil,
    source: { id: sku.id, categoryId: sku.product.categoryId, isDemo: sku.product.isDemo, deliveryKind: sku.deliveryKind },
  } };
}
