import { z } from "zod";

export const orderReference = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
export const checkoutInput = z.strictObject({
  skuId: orderReference,
  requestId: z.uuid(),
  confirmation: z.string().regex(/^[a-f0-9]{64}$/),
  accepted: z.literal(true),
});
export type CheckoutInput = z.infer<typeof checkoutInput>;

export function safeLoginReturn(value: string | string[] | undefined) {
  return typeof value === "string" && (value === "/request" || /^\/enterprise(?:\?(?:type=(?:personal|guide)|sku=[A-Za-z0-9_-]{1,100}))?$/.test(value) || /^\/checkout\/[A-Za-z0-9_-]{1,100}$/.test(value)) ? value : "/account";
}
