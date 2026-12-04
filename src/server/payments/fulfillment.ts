import type { Prisma, ProcurementHoldReason } from "@prisma/client";
import { env } from "@/lib/env";
import { publicCategoryIds } from "@/server/catalog/categories";
import { eligibleOffer, offerEligibilitySelect, skuEligibilitySelect } from "@/server/catalog/eligibility";

export async function procurementHold(tx: Prisma.TransactionClient, item: {
  skuId: string; supplierOfferId: string; unitPriceCents: number; estimatedCostCents: number;
}, now: Date): Promise<ProcurementHoldReason | null> {
  // Keep the observed SKU, supplier and offer unchanged until the payment/queue transaction commits.
  const locked = await tx.$queryRaw<{ categoryId: string }[]>`
    SELECT p."categoryId" FROM "Sku" sku
    JOIN "Product" p ON p.id = sku."productId"
    JOIN "SupplierOffer" offer ON offer."skuId" = sku.id AND offer.id = ${item.supplierOfferId}
    JOIN "Supplier" supplier ON supplier.id = offer."supplierId"
    WHERE sku.id = ${item.skuId} FOR SHARE OF sku, p, offer, supplier
  `;
  if (!locked.length) return "OFFER_UNAVAILABLE";
  const sku = await tx.sku.findUnique({ where: { id: item.skuId }, select: {
    ...skuEligibilitySelect,
    product: { select: { status: true, categoryId: true, isDemo: true } },
    offers: { where: { id: item.supplierOfferId }, select: offerEligibilitySelect },
  } });
  if (!sku || sku.product.status !== "ACTIVE" || (env.NODE_ENV === "production" && sku.product.isDemo)) return "OFFER_UNAVAILABLE";

  const categories = await tx.$queryRaw<{ id: string; parentId: string | null; status: string; isDemo: boolean }[]>`
    WITH RECURSIVE ancestry AS (
      SELECT id, "parentId" FROM "Category" WHERE id = ${locked[0].categoryId}
      UNION
      SELECT p.id, p."parentId" FROM "Category" p JOIN ancestry a ON p.id = a."parentId"
    )
    SELECT c.id, c."parentId", c.status::text, c."isDemo"
    FROM "Category" c JOIN ancestry a ON a.id = c.id FOR SHARE OF c
  `;
  if (!publicCategoryIds(categories, env.NODE_ENV !== "production").has(sku.product.categoryId)) return "OFFER_UNAVAILABLE";
  const offer = eligibleOffer({ ...sku, priceCents: item.unitPriceCents }, sku.offers, now,
    env.NODE_ENV !== "production" && sku.product.isDemo);
  if (!offer || offer.costCents === null) return "OFFER_UNAVAILABLE";
  return offer.costCents > item.estimatedCostCents ? "COST_INCREASED" : null;
}
