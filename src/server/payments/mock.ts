import { createHmac, timingSafeEqual } from "node:crypto";
import { authConfig } from "@/lib/auth/config";
import { db } from "@/lib/db";
import { merchantObservation } from "@/lib/aftercare/validation";
import { HttpError } from "@/lib/http";
import type { PaymentIntent, PaymentProvider, PaymentQuery, RefundIntent, RefundObservation, RefundResult } from "@/lib/payments/types";
import { mockMerchant, mockPaymentEnabled } from "./config";
import { completeObservation } from "./validation";

export function assertMockEnabled() {
  if (!mockPaymentEnabled) throw new HttpError(404, "通道不存在。");
}

export function signMockNotification(rawBody: string) {
  assertMockEnabled();
  return createHmac("sha256", authConfig.secret).update("ai-market.mock-payment.v1\0").update(rawBody).digest("hex");
}

export class MockPaymentProvider implements PaymentProvider {
  async create(intent: PaymentIntent) {
    assertMockEnabled();
    const rawBody = JSON.stringify({
      merchantRef: mockMerchant, externalRef: intent.externalRef, eventKey: `capture-${intent.externalRef}`,
      orderId: intent.orderId, orderNumber: intent.orderNumber, state: "SUCCEEDED",
      amountCents: intent.amountCents, currencyCode: intent.currencyCode, receivedAt: intent.createdAt.toISOString(),
    });
    return { kind: "SIGNED_NOTIFICATION" as const, rawBody, signature: signMockNotification(rawBody) };
  }

  async query(externalRef: string): Promise<PaymentQuery> {
    assertMockEnabled();
    const event = await db.paymentEvent.findFirst({
      where: { provider: "mock", merchantRef: mockMerchant, eventKey: `capture-${externalRef}` },
      select: { outcome: true, state: true },
    });
    if (event) return { status: event.state, outcome: event.outcome };
    const attempt = await db.payment.findUnique({ where: { provider_externalRef: { provider: "mock", externalRef } }, select: { status: true } });
    return { status: attempt?.status ?? "UNKNOWN" };
  }

  async verifyNotification(rawBody: string, signature: string | null) {
    assertMockEnabled();
    const expected = signMockNotification(rawBody);
    if (!signature || !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) {
      throw new HttpError(403, "通知签名无效。");
    }
    let input: unknown;
    try { input = JSON.parse(rawBody); } catch { throw new HttpError(400, "通知格式无效。"); }
    const parsed = completeObservation.safeParse(input);
    if (!parsed.success) throw new HttpError(400, "通知内容无效。");
    return parsed.data;
  }

  async refund(intent: RefundIntent): Promise<RefundResult> {
    assertMockEnabled();
    if (intent.merchantRef !== mockMerchant) throw new HttpError(409, "退款渠道不匹配。");
    const observation: RefundObservation = {
      ...intent, status: "SUCCEEDED", externalRef: `mock-refund-${intent.requestKey}`, occurredAt: new Date().toISOString(),
    };
    const row = await db.mockRefundTransfer.upsert({
      where: { requestKey: intent.requestKey }, create: { requestKey: intent.requestKey, payload: observation }, update: {},
    });
    return merchantObservation.parse(row.payload);
  }

  async queryRefund(requestKey: string): Promise<RefundResult> {
    assertMockEnabled();
    const row = await db.mockRefundTransfer.findUnique({ where: { requestKey } });
    return row ? merchantObservation.parse(row.payload) : { status: "UNKNOWN" };
  }

  async verifyRefundNotification(rawBody: string, signature: string | null) {
    const expected = signMockRefundNotification(rawBody);
    if (!signature || !/^[a-f0-9]{64}$/.test(signature) ||
        !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(expected, "hex"))) {
      throw new HttpError(403, "退款通知签名无效。");
    }
    try { return merchantObservation.parse(JSON.parse(rawBody)); }
    catch { throw new HttpError(400, "退款通知格式无效。"); }
  }
}

export function signMockRefundNotification(rawBody: string) {
  assertMockEnabled();
  return createHmac("sha256", authConfig.secret).update("ai-market.mock-refund.v1\0").update(rawBody).digest("hex");
}
