import { z } from "zod";
import { orderReference } from "@/lib/orders/validation";

export const bankRef = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,119}$/);
export const observationInput = z.strictObject({
  merchantRef: bankRef,
  eventKey: bankRef,
  externalRef: bankRef,
  orderId: orderReference,
  orderNumber: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/),
  state: z.enum(["SUCCEEDED", "FAILED", "CLOSED", "UNKNOWN"]),
  amountCents: z.number().int().min(1).max(2_147_483_647).optional(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/).optional(),
  receivedAt: z.iso.datetime({ offset: true }).optional(),
});

export const completeObservation = observationInput.refine((value) => value.state !== "SUCCEEDED" ||
  (value.amountCents !== undefined && value.currencyCode !== undefined && value.receivedAt !== undefined));

export const manualInput = observationInput.omit({ eventKey: true }).extend({
  evidenceType: z.enum(["BANK_STATEMENT", "MERCHANT_LEDGER"]),
  evidenceRef: bankRef,
  attested: z.literal(true),
}).refine((value) => value.state !== "SUCCEEDED" ||
  (value.amountCents !== undefined && value.currencyCode !== undefined && value.receivedAt !== undefined));

export type ManualInput = z.infer<typeof manualInput>;
