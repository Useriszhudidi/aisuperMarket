import { z } from "zod";
import { orderReference } from "@/lib/orders/validation";

const opaqueRef = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/);
const optionalText = z.string().trim().min(1).max(800).optional();
const date = z.iso.datetime({ offset: true });

export const procurementInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("claim"), requestId: z.uuid(), offerId: orderReference }),
  z.strictObject({ action: z.literal("unknown"), attemptId: orderReference, reason: optionalText.unwrap() }),
  z.strictObject({ action: z.literal("failed"), attemptId: orderReference, reason: optionalText.unwrap(), evidenceRef: opaqueRef, attested: z.literal(true) }),
  z.strictObject({ action: z.literal("expense"), attemptId: orderReference, actualCostCents: z.number().int().min(0).max(2_147_483_647),
    externalOrderRef: opaqueRef, evidenceRef: opaqueRef, occurredAt: date.optional(), attested: z.literal(true) }),
  z.strictObject({ action: z.literal("confirm"), attemptId: orderReference, actualCostCents: z.number().int().min(0).max(2_147_483_647).optional(),
    externalOrderRef: opaqueRef.optional(), evidenceRef: opaqueRef, eta: date, occurredAt: date.optional(), attested: z.literal(true) }),
]);
export type ProcurementInput = z.infer<typeof procurementInput>;

export const deliveryInput = z.strictObject({
  requestId: z.uuid(),
  event: z.enum(["HANDOVER", "MILESTONE", "SHIPPED", "SIGNED", "SUPPLEMENT"]),
  summary: z.string().trim().min(2).max(500),
  instructions: optionalText, expiresAt: date.optional(), occurredAt: date.optional(),
  carrier: z.string().trim().min(1).max(80).optional(), trackingRef: opaqueRef.optional(), evidenceRef: opaqueRef.optional(),
  secretKind: z.enum(["ACTIVATION_CODE", "DIGITAL_MATERIAL"]).optional(),
  secret: z.string().trim().min(1).max(16_384).optional(),
}).refine((input) => Boolean(input.secret) === Boolean(input.secretKind) &&
  (input.secretKind !== "ACTIVATION_CODE" || Boolean(input.secret && /^[A-Za-z0-9_+./= -]{1,1024}$/.test(input.secret))));
export type DeliveryInput = z.infer<typeof deliveryInput>;

export const recipientInput = z.strictObject({
  name: z.string().trim().min(2).max(60),
  phone: z.string().trim().regex(/^\+?[\d -]{7,24}$/),
  address: z.string().trim().min(5).max(250),
  confirmed: z.literal(true),
});
export const acceptInput = z.strictObject({ versionId: orderReference });
export const refundRequestInput = z.strictObject({ reason: z.enum(["NOT_DELIVERED", "QUALITY", "OTHER"]), requestKey: z.uuid().optional() });
