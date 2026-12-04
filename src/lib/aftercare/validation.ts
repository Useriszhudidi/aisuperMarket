import { z } from "zod";
import { orderReference } from "@/lib/orders/validation";

export const supportKinds = ["USAGE", "NOT_DELIVERED", "QUALITY", "REFUND", "OTHER"] as const;
export const supportStatuses = ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"] as const;
export const refundStatuses = ["REQUESTED", "APPROVED", "REJECTED", "PROCESSING", "SUCCEEDED", "FAILED", "WITHDRAWN"] as const;
export const supportBody = z.string().trim().min(2).max(2000);
export const refundReason = z.enum(["NOT_DELIVERED", "QUALITY", "OTHER"]);
export const supportCreate = z.strictObject({
  orderId: orderReference, requestKey: z.uuid(), kind: z.enum(supportKinds),
  subject: z.string().trim().min(2).max(100), body: supportBody, reason: refundReason.optional(),
}).refine((value) => (value.kind === "REFUND") === Boolean(value.reason));

export const supportAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("reply"), requestKey: z.uuid(), body: supportBody }),
  z.strictObject({ action: z.enum(["claim", "resolve", "close", "reopen"]) }),
]);

export const money = z.number().int().min(1).max(2_147_483_647);
export const reference = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{1,119}$/);
export const stamp = z.iso.datetime({ offset: true });
const note = z.string().trim().min(2).max(600);
export const merchantObservation = z.strictObject({
  requestKey: z.uuid(), orderId: orderReference, merchantRef: reference, originalExternalRef: reference,
  externalRef: reference, amountCents: money, currencyCode: z.string().regex(/^[A-Z]{3}$/),
  status: z.enum(["PENDING", "UNKNOWN", "FAILED", "SUCCEEDED"]), occurredAt: stamp,
});
export const financeAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["approve", "reject"]), note }),
  z.strictObject({ action: z.literal("suggest"), note }),
  z.strictObject({ action: z.literal("execute"), requestKey: z.uuid() }),
  z.strictObject({ action: z.literal("query") }),
  z.strictObject({ action: z.literal("verify"), observation: merchantObservation, evidenceRef: reference, attested: z.literal(true) }),
]);
export const financeLedgerInput = z.strictObject({
  externalRef: reference, evidenceRef: reference, amountCents: money, occurredAt: stamp, attested: z.literal(true),
});
export const feeInput = financeLedgerInput.extend({ kind: z.enum(["CHARGED", "RECOVERED"]) });
export const abnormalInput = z.strictObject({ requestKey: z.uuid(), evidenceRef: reference, note });
