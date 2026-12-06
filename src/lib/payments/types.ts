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

export type RefundIntent = {
  requestKey: string; orderId: string; merchantRef: string; originalExternalRef: string; notifyUrl?: string;
  amountCents: number; currencyCode: "CNY";
};
export type RefundObservation = Omit<RefundIntent, "currencyCode"> & {
  status: "PENDING" | "SUCCEEDED" | "FAILED" | "UNKNOWN";
  externalRef: string; currencyCode: string; occurredAt: string;
};
export type RefundResult = RefundObservation | { status: "UNKNOWN" };

export type PaymentCreation = { kind: "SIGNED_NOTIFICATION"; rawBody: string; signature: string }
  | { kind: "REDIRECT"; url: string }
  | { kind: "UNKNOWN" };
export type PaymentQuery = { status: "PENDING" | PaymentEventState; outcome?: PaymentEventOutcome };

export interface PaymentProvider<
  Intent = PaymentIntent,
  Creation = PaymentCreation,
  Query = PaymentQuery,
  Signature = string | null,
  Observation = PaymentStatusObservation,
  RefundResponse = RefundResult,
> {
  create(intent: Intent): Promise<Creation>;
  query(externalRef: string): Promise<Query>;
  verifyNotification(rawBody: string, signature: Signature): Promise<Observation>;
  refund(intent: RefundIntent): Promise<RefundResponse>;
  queryRefund(requestKey: string): Promise<RefundResponse>;
}
