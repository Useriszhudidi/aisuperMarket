import type { Prisma, ProcurementHoldReason } from "@prisma/client";
import { env } from "@/lib/env";
import { publicCategoryIds } from "@/server/catalog/categories";
import { eligibleOffer, offerEligibilitySelect, skuEligibilitySelect } from "@/server/catalog/eligibility";

type Sale = { skuId: string; supplierOfferId: string; unitPriceCents: number; estimatedCostCents: number };
type OfferResult = { reason: ProcurementHoldReason } | { offer: {
  id: string; label: string; costCents: number; selfFulfilled: boolean; supplier: { id: string; name: string };
} };

export async function procurementHold(tx: Prisma.TransactionClient, item: Sale, now: Date) {
  const result = await checkProcurementOffer(tx, item, now);
  return "reason" in result ? result.reason : null;
}

export async function checkProcurementOffer(tx: Prisma.TransactionClient, item: Sale, now: Date,
  includeDemo = env.NODE_ENV !== "production", actualCost?: number): Promise<OfferResult> {
  // Keep the observed SKU, supplier and offer unchanged until the payment/queue transaction commits.
  const locked = await tx.$queryRaw<{ categoryId: string }[]>`
    SELECT p."categoryId" FROM "Sku" sku
    JOIN "Product" p ON p.id = sku."productId"
    JOIN "SupplierOffer" offer ON offer."skuId" = sku.id AND offer.id = ${item.supplierOfferId}
    JOIN "Supplier" supplier ON supplier.id = offer."supplierId"
    WHERE sku.id = ${item.skuId} FOR SHARE OF sku, p, offer, supplier
  `;
  if (!locked.length) return { reason: "OFFER_UNAVAILABLE" };
  const sku = await tx.sku.findUnique({ where: { id: item.skuId }, select: {
    ...skuEligibilitySelect,
    product: { select: { status: true, categoryId: true, isDemo: true } },
    offers: { where: { id: item.supplierOfferId }, select: { ...offerEligibilitySelect, id: true, label: true, selfFulfilled: true,
      supplier: { select: { ...offerEligibilitySelect.supplier.select, id: true, name: true } } } },
  } });
  if (!sku || sku.product.status !== "ACTIVE" || (!includeDemo && sku.product.isDemo)) return { reason: "OFFER_UNAVAILABLE" };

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
  const offer = eligibleOffer({ ...sku, priceCents: item.unitPriceCents }, sku.offers, now, includeDemo && sku.product.isDemo);
  if (!offer || offer.costCents === null) return { reason: "OFFER_UNAVAILABLE" };
  if (offer.costCents > item.estimatedCostCents || (actualCost !== undefined && actualCost > item.estimatedCostCents)) {
    return { reason: "COST_INCREASED" };
  }
  if (actualCost !== undefined && !eligibleOffer({ ...sku, priceCents: item.unitPriceCents },
    [{ ...offer, costCents: actualCost }], now, includeDemo && sku.product.isDemo)) return { reason: "OFFER_UNAVAILABLE" };
  return { offer: { ...offer, costCents: offer.costCents } };
}
