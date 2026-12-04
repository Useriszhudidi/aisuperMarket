import type { PaymentEventOutcome, PaymentEventState } from "@prisma/client";

export type PaymentStatusObservation = {
  merchantRef: string;
  externalRef: string;
  eventKey: string;
  orderId: string;
  orderNumber: string;
  state: PaymentEventState;
  amountCents?: number;
  currencyCode?: string;
  receivedAt?: string;
};

export type PaymentIntent = {
  externalRef: string;
  orderId: string;
  orderNumber: string;
  amountCents: number;
  currencyCode: "CNY";
  createdAt: Date;
};

export type RefundObservation = { status: "PENDING" | "SUCCEEDED" | "FAILED" | "UNKNOWN"; externalRef?: string };

export type PaymentCreation = { kind: "SIGNED_NOTIFICATION"; rawBody: string; signature: string }
  | { kind: "REDIRECT"; url: string }
  | { kind: "UNKNOWN" };
export type PaymentQuery = { status: "PENDING" | PaymentEventState; outcome?: PaymentEventOutcome };

export interface PaymentProvider {
  create(intent: PaymentIntent): Promise<PaymentCreation>;
  query(externalRef: string): Promise<PaymentQuery>;
  verifyNotification(rawBody: string, signature: string | null): Promise<PaymentStatusObservation>;
  refund(request: { externalRef: string; amountCents: number; refundKey: string }): Promise<RefundObservation>;
  queryRefund(refundKey: string): Promise<RefundObservation>;
}
