import { describe, expect, it } from "vitest";
import { cancelReason, orderState } from "@/lib/orders/state";
import { checkoutInput, safeLoginReturn } from "@/lib/orders/validation";

const now = new Date("2026-12-04T12:00:00Z");
const open = { status: "OPEN", expiresAt: now, payments: [] } as const;

describe("04A order boundaries", () => {
  it("treats expiry exactly at the deadline as expired", () => {
    expect(orderState(open, now)).toBe("EXPIRED");
    expect(cancelReason(open, now)).toBe("EXPIRED");
    expect(orderState({ ...open, expiresAt: new Date(now.getTime() + 1) }, now)).toBe("AWAITING_PAYMENT");
  });

  it("does not allow cancellation while a payment is pending or verified", () => {
    for (const status of ["PENDING", "SUCCEEDED"] as const) {
      expect(cancelReason({ ...open, payments: [{ status }] }, now)).toBeNull();
    }
    expect(orderState({ ...open, payments: [{ status: "PENDING" }] }, now)).toBe("PAYMENT_PENDING");
    expect(orderState({ ...open, payments: [{ status: "SUCCEEDED" }] }, now)).toBe("PAID");
  });

  it("accepts only confirmation fields and permits only checkout as a login return target", () => {
    const intent = { skuId: "sample", requestId: "5c9c4099-7ea9-4596-b873-7acee0d840ba", confirmation: "a".repeat(64), accepted: true };
    expect(checkoutInput.safeParse(intent).success).toBe(true);
    expect(checkoutInput.safeParse({ ...intent, priceCents: 1 }).success).toBe(false);
    expect(checkoutInput.safeParse({ ...intent, accepted: false }).success).toBe(false);
    expect(safeLoginReturn("/checkout/sample")).toBe("/checkout/sample");
    expect(safeLoginReturn("//evil.example.test")).toBe("/account");
    expect(safeLoginReturn("/checkout/../admin")).toBe("/account");
  });
});
