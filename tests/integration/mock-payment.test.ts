import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { PaymentStatusObservation } from "@/lib/payments/types";
import { cancelOrder } from "@/server/orders/write";
import { findOwnedOrder } from "@/server/orders/read";
import { mockMerchant } from "@/server/payments/config";
import { signMockNotification } from "@/server/payments/mock";
import { receiveMockNotification, simulateOrderPayment } from "@/server/payments/settlement";
import { paymentFixture } from "./payment-fixture";

type Order = Awaited<ReturnType<typeof paymentFixture>>["order"];

function body(order: Order, ref: string, extra: Partial<PaymentStatusObservation> = {}) {
  return JSON.stringify({
    merchantRef: mockMerchant, externalRef: ref, eventKey: `event-${ref}`, orderId: order.id, orderNumber: order.number,
    state: "SUCCEEDED", amountCents: order.totalCents, currencyCode: "CNY", receivedAt: new Date().toISOString(), ...extra,
  });
}
function send(raw: string) { return receiveMockNotification(raw, signMockNotification(raw)); }
const reason = (orderId: string) => db.paymentException.findMany({ where: { orderId }, select: { reason: true } });

afterAll(async () => { await db.$disconnect(); });

describe("04B mock notification and atomic settlement", () => {
  it("keeps one verified transaction and task under many concurrent replays and later failed notifications", async () => {
    const { order, tag } = await paymentFixture();
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(0);
    const raw = body(order, tag);
    await expect(receiveMockNotification(raw + " ", signMockNotification(raw))).rejects.toMatchObject({ status: 403 });
    const results = await Promise.all(Array.from({ length: 24 }, () => send(raw)));
    expect(results.filter(({ replayed }) => !replayed)).toHaveLength(1);
    expect(results.every(({ outcome }) => outcome === "VERIFIED")).toBe(true);
    const followups = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      send(body(order, tag, { eventKey: `replay-${tag}-${i}` }))));
    expect(followups.every(({ outcome }) => outcome === "IGNORED")).toBe(true);
    await send(body(order, tag, { eventKey: `failed-${tag}`, state: "FAILED" }));
    expect(await db.payment.findMany({ where: { orderId: order.id }, select: { status: true } })).toEqual([{ status: "SUCCEEDED" }]);
    expect(await db.paymentReceipt.count({ where: { externalRef: tag } })).toBe(1);
    expect(await db.procurement.findMany({ where: { orderId: order.id }, select: { status: true } })).toEqual([{ status: "PENDING" }]);
  });

  it("preserves and deduplicates mismatched, cross-order and duplicate incoming funds", async () => {
    const { order, tag } = await paymentFixture();
    const placed = await paymentFixture();
    await send(body(order, `${tag}-amount`, { amountCents: 1 }));
    await send(body(order, `${tag}-currency`, { currencyCode: "USD" }));
    await send(body(order, `${tag}-merchant`, { merchantRef: "different-merchant" }));
    await send(body(order, `${tag}-identity`, { orderNumber: placed.order.number }));
    expect(await reason(order.id)).toEqual(expect.arrayContaining([
      { reason: "AMOUNT_MISMATCH" }, { reason: "CURRENCY_MISMATCH" }, { reason: "MERCHANT_MISMATCH" }, { reason: "ORDER_MISMATCH" },
    ]));
    expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(0);
    expect(await db.paymentReceipt.count({ where: { firstEvent: { orderId: order.id } } })).toBe(4);

    const references = [`${tag}-first`, `${tag}-second`];
    const results = await Promise.all(references.map((reference) => send(body(placed.order, reference))));
    expect(results.map(({ outcome }) => outcome).sort()).toEqual(["EXCEPTION", "VERIFIED"]);
    const verified = references[results.findIndex(({ outcome }) => outcome === "VERIFIED")];
    const duplicate = references[results.findIndex(({ outcome }) => outcome === "EXCEPTION")];
    await send(body(placed.order, duplicate, { eventKey: `${tag}-same-unmatched-transfer` }));
    await send(body(order, verified, { eventKey: `${tag}-cross-order-claim` }));
    expect(await reason(order.id)).toContainEqual({ reason: "REFERENCE_CONFLICT" });
    expect(await reason(placed.order.id)).toEqual([{ reason: "DUPLICATE_PAYMENT" }]);
    expect(await db.paymentReceipt.count({ where: { firstEvent: { orderId: placed.order.id } } })).toBe(2);
    expect(await db.procurement.count({ where: { orderId: placed.order.id } })).toBe(1);
  });

  it("shares the order lock with cancellation and records cancelled or expired receipts for review", async () => {
    const { order, buyer, tag } = await paymentFixture();
    const [cancelled, settlement] = await Promise.allSettled([cancelOrder(buyer.id, order.id), send(body(order, tag))]);
    expect(settlement.status).toBe("fulfilled");
    if (cancelled.status === "fulfilled") {
      expect(await reason(order.id)).toEqual([{ reason: "LATE_PAYMENT" }]);
      expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(0);
    } else {
      expect(cancelled.reason).toMatchObject({ status: 409 });
      expect(await db.procurement.count({ where: { orderId: order.id } })).toBe(1);
    }
    expect(await db.paymentReceipt.count({ where: { externalRef: tag } })).toBe(1);

    const cancelledFirst = await paymentFixture();
    await cancelOrder(cancelledFirst.buyer.id, cancelledFirst.order.id);
    await send(body(cancelledFirst.order, cancelledFirst.tag));
    expect(await reason(cancelledFirst.order.id)).toEqual([{ reason: "LATE_PAYMENT" }]);
    expect(await db.procurement.count({ where: { orderId: cancelledFirst.order.id } })).toBe(0);

    const expired = await paymentFixture(1600);
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, expired.order.expiresAt.getTime() - Date.now()) + 30));
    await send(body(expired.order, expired.tag));
    expect(await reason(expired.order.id)).toEqual([{ reason: "LATE_PAYMENT" }]);
    expect(await db.procurement.count({ where: { orderId: expired.order.id } })).toBe(0);
  });

  it("blocks cancellation on unknown status until a trusted resolution", async () => {
    const { order, buyer, tag } = await paymentFixture();
    await send(body(order, tag, { state: "UNKNOWN", receivedAt: undefined, amountCents: undefined }));
    await send(body(order, tag, { eventKey: `again-${tag}`, state: "UNKNOWN", receivedAt: undefined, amountCents: undefined }));
    expect(await reason(order.id)).toEqual([{ reason: "STATUS_UNKNOWN" }]);
    await expect(cancelOrder(buyer.id, order.id)).rejects.toMatchObject({ status: 409 });
    await expect(db.order.update({ where: { id: order.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: "CUSTOMER" } })).rejects.toThrow();
    await send(body(order, tag, { eventKey: `closed-${tag}`, state: "CLOSED" }));
    expect(await db.paymentException.count({ where: { orderId: order.id, resolvedAt: null } })).toBe(0);
    await expect(cancelOrder(buyer.id, order.id)).resolves.toEqual({ id: order.id });
  });

  it("holds procurement when cost increases or authorization expires, preserves actual payment and limits simulation ownership", async () => {
    const cost = await paymentFixture();
    const revoked = await paymentFixture();
    await expect(simulateOrderPayment(cost.buyer.id, revoked.order.id)).rejects.toMatchObject({ status: 404 });
    await db.supplierOffer.update({ where: { id: cost.offer.id }, data: { costCents: 4700 } });
    await db.supplierOffer.update({ where: { id: revoked.offer.id }, data: { authorization: "REJECTED" } });
    for (const [fixture, holdReason] of [[cost, "COST_INCREASED"], [revoked, "OFFER_UNAVAILABLE"]] as const) {
      await send(body(fixture.order, fixture.tag));
      expect(await db.procurement.findUnique({ where: { orderId: fixture.order.id } })).toMatchObject({ status: "ON_HOLD", holdReason });
      expect(await db.payment.findFirst({ where: { orderId: fixture.order.id } })).toMatchObject({ status: "SUCCEEDED", receivedCents: 12000 });
      expect((await findOwnedOrder(fixture.buyer.id, fixture.order.id))?.state).toBe("PAID_ON_HOLD");
      await expect(db.procurement.update({
        where: { orderId: fixture.order.id }, data: { status: "PROCESSING", holdReason: null },
      })).rejects.toThrow();
    }
  });
});
