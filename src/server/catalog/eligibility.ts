import type { Prisma } from "@prisma/client";

export const offerEligibilitySelect = {
  status: true, authorization: true, authorizationRef: true, currency: true,
  costCents: true, validFrom: true, validUntil: true, leadTime: true,
  supplier: { select: { status: true, isDemo: true } },
} satisfies Prisma.SupplierOfferSelect;

export const skuEligibilitySelect = {
  status: true, priceMode: true, currency: true, priceCents: true, saleEnabled: true,
  minMarginBps: true, authorization: true, authorizationRef: true, refundPolicyVersion: true,
} satisfies Prisma.SkuSelect;

type Offer = Prisma.SupplierOfferGetPayload<{ select: typeof offerEligibilitySelect }>;
type Candidate = Prisma.SkuGetPayload<{ select: typeof skuEligibilitySelect }>;

export function eligibleOffer<T extends Offer>(sku: Candidate, offers: readonly T[], now: Date, includeDemo: boolean) {
  const price = sku.priceCents;
  const floor = sku.minMarginBps;
  if (sku.status !== "ACTIVE" || sku.priceMode !== "FIXED" || !sku.saleEnabled || sku.currency !== "CNY" ||
      sku.authorization !== "VERIFIED" || !sku.authorizationRef?.trim() || !sku.refundPolicyVersion.trim() ||
      price === null || price <= 0 || floor === null || floor <= 0 || floor > 10_000) return undefined;

  return offers.find((offer) => offer.status === "CONFIRMED" && offer.supplier.status === "ACTIVE" &&
    (includeDemo || !offer.supplier.isDemo) && offer.authorization === "VERIFIED" && Boolean(offer.authorizationRef?.trim()) &&
    Boolean(offer.leadTime.trim()) && offer.currency === sku.currency && offer.costCents !== null && offer.costCents >= 0 &&
    offer.validFrom !== null && offer.validUntil !== null && offer.validFrom <= now && now < offer.validUntil &&
    (price - offer.costCents) * 10_000 >= price * floor);
}
