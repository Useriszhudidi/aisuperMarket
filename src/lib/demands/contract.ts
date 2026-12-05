import { z } from "zod";
import { deliveryIds, maxBudgetCents, restrictionIds, scenarioIds } from "@/lib/guide/contract";
import { orderReference } from "@/lib/orders/validation";

const budget = z.number().int().min(0).max(maxBudgetCents);
const description = z.string().trim().min(2).max(1500);
const requirements = z.string().trim().min(1).max(800).optional();
const base = {
  requestId: z.uuid(), description,
  budgetMinCents: budget.optional(), budgetCents: budget.optional(),
  scenario: z.enum(scenarioIds).optional(), deliveryKind: z.enum(deliveryIds).optional(),
  restrictions: z.array(z.enum(restrictionIds)).max(3).optional(), deliveryRequirements: requirements,
};
const budgetRange = (input: { budgetMinCents?: number; budgetCents?: number }) =>
  input.budgetMinCents === undefined || input.budgetCents === undefined || input.budgetMinCents <= input.budgetCents;
export const customerDemandInput = z.strictObject({
  ...base, source: z.enum(["GUIDE","PERSONAL","ENTERPRISE","INQUIRY"]), confirmed: z.literal(true),
  inquirySkuId: orderReference.optional(),
}).refine((input) => budgetRange(input) && (input.source === "INQUIRY") === Boolean(input.inquirySkuId));
export const manualDemandInput = z.strictObject({
  ...base, buyerId: orderReference.optional(), legalRef: z.string().trim().regex(/^[A-Za-z0-9._-]{2,100}$/), attested: z.literal(true),
}).refine(budgetRange);
export const demandsAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("confirm") }),
  z.strictObject({ action: z.literal("claim") }),
  z.strictObject({ action: z.literal("close") }),
  z.strictObject({ action: z.literal("supplement"), note: z.string().trim().min(2).max(1000) }),
  z.strictObject({ action: z.literal("followup"), note: z.string().trim().min(2).max(1000) }),
  z.strictObject({ action: z.literal("match"), offerId: orderReference }),
  z.strictObject({ action: z.literal("bind"), buyerId: orderReference }),
]);

export const quoteDraftInput = z.strictObject({
  requestId: z.uuid(), title: z.string().trim().min(2).max(100),
  scope: z.string().trim().min(2).max(1500),
  amountCents: z.number().int().min(1).max(maxBudgetCents),
  timing: z.string().trim().min(2).max(200), acceptanceCriteria: z.string().trim().min(2).max(1000),
  limits: z.string().trim().min(2).max(800), refundTerms: z.string().trim().min(2).max(1000),
  refundPolicyVersion: z.string().trim().regex(/^[A-Za-z0-9._-]{1,48}$/),
  expiresAt: z.iso.datetime({ offset: true }),
});
export const acceptQuoteInput = z.strictObject({ confirmation: z.string().regex(/^[a-f0-9]{64}$/), accepted: z.literal(true) });
