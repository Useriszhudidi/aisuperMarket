import type { Prisma } from "@prisma/client";
import { env } from "@/lib/env";
import { frozenRefunds } from "@/server/fulfillment/transaction";

export type OpsQuery = Record<string, string | string[] | undefined>;
export type DataScope = "LIVE" | "DEMO" | "ALL";
export function dataScope(query: OpsQuery, fallback: DataScope = "ALL"): DataScope {
  if (env.NODE_ENV === "production") return "LIVE";
  return query.scope === "LIVE" || query.scope === "DEMO" || query.scope === "ALL" ? query.scope : fallback;
}

const demoOrder: Prisma.OrderWhereInput = { OR: [
  { buyer: { isDemo: true } }, { item: { sku: { product: { isDemo: true } } } }, { payments: { some: { provider: { in: ["mock", "wechat_test"] } } } },
] };
const demoSupply: Prisma.SupplierOfferWhereInput = { OR: [
  { supplier: { isDemo: true } }, { sku: { product: { OR: [{ isDemo: true }, { category: { isDemo: true } }] } } },
] };
const demoDemand: Prisma.GuideDemandWhereInput = { OR: [
  { buyer: { isDemo: true } }, { createdBy: { isDemo: true } },
  { inquirySku: { product: { isDemo: true } } }, { matchedOffer: demoSupply },
] };
const demoQuote: Prisma.QuoteVersionWhereInput = { OR: [{ quote: { demand: demoDemand } }, { supplierOffer: demoSupply }] };
const demoProcurement: Prisma.ProcurementWhereInput = { OR: [{ order: demoOrder }, { supplierOffer: demoSupply }] };
const demoSupport: Prisma.SupportTicketWhereInput = { OR: [{ order: demoOrder }, { refund: { simulated: true } }] };
const demoRefund: Prisma.RefundWhereInput = { OR: [{ simulated: true }, { order: demoOrder }] };
const demoPayment: Prisma.PaymentWhereInput = { OR: [{ provider: { in: ["mock", "wechat_test"] } }, { order: demoOrder }] };
const demoEvent: Prisma.PaymentEventWhereInput = { OR: [{ provider: { in: ["mock", "wechat_test"] } }, { order: demoOrder }] };

export const scopeOrder = (scope: DataScope): Prisma.OrderWhereInput => scope === "DEMO" ? demoOrder : scope === "LIVE" ? { NOT: demoOrder } : {};
export const scopeDemand = (scope: DataScope): Prisma.GuideDemandWhereInput => scope === "DEMO" ? demoDemand : scope === "LIVE" ? { NOT: demoDemand } : {};
export const scopeQuote = (scope: DataScope): Prisma.QuoteVersionWhereInput => scope === "DEMO" ? demoQuote : scope === "LIVE" ? { NOT: demoQuote } : {};
export const scopeProcurement = (scope: DataScope): Prisma.ProcurementWhereInput => scope === "DEMO" ? demoProcurement : scope === "LIVE" ? { NOT: demoProcurement } : {};
export const scopeSupport = (scope: DataScope): Prisma.SupportTicketWhereInput => scope === "DEMO" ? demoSupport : scope === "LIVE" ? { NOT: demoSupport } : {};
export const scopeRefund = (scope: DataScope): Prisma.RefundWhereInput => scope === "DEMO" ? demoRefund : scope === "LIVE" ? { NOT: demoRefund } : {};
export const scopePayment = (scope: DataScope): Prisma.PaymentWhereInput => scope === "DEMO" ? demoPayment : scope === "LIVE" ? { NOT: demoPayment } : {};
export const scopeEvent = (scope: DataScope): Prisma.PaymentEventWhereInput => scope === "DEMO" ? demoEvent : scope === "LIVE" ? { NOT: demoEvent } : {};
export const scopeSupply = (scope: DataScope): Prisma.SupplierOfferWhereInput => scope === "DEMO" ? demoSupply : scope === "LIVE" ? { NOT: demoSupply } : {};

const day = 86_400_000;
export const throughDays = (now: Date, days: number) => new Date(+now + days * day);
const clearOrder: Prisma.OrderWhereInput = {
  status: "OPEN", refunds: { none: { status: { in: [...frozenRefunds] } } }, paymentExceptions: { none: { resolvedAt: null } },
};
export const awaitingQuotePayment = (now: Date): Prisma.OrderWhereInput => ({
  ...clearOrder, quoteVersionId: { not: null }, expiresAt: { gt: now }, payments: { none: { status: { in: ["PENDING", "SUCCEEDED"] } } },
});
export const pendingProcurement: Prisma.ProcurementWhereInput = { status: "PENDING", order: clearOrder, spends: { none: { exception: true } } };
export const unknownProcurement = { status: "PROCESSING", attempts: { some: { status: "UNKNOWN" } } } as const;
export const procurementReview: Prisma.ProcurementWhereInput = { OR: [
  { status: { in: ["ON_HOLD", "FAILED"] } }, unknownProcurement, { spends: { some: { exception: true } } },
] };
export const pendingDelivery: Prisma.OrderWhereInput = {
  ...clearOrder, procurement: { status: "PURCHASED", spends: { none: { exception: true } } },
  OR: [{ delivery: null }, { delivery: { status: "PENDING" } }],
};
export const lateDelivery = (now: Date): Prisma.OrderWhereInput => ({
  AND: [pendingDelivery, { procurement: { attempts: { some: { status: "PURCHASED", eta: { lt: now } } } } }],
});
export const newDemand: Prisma.GuideDemandWhereInput = { status: "NEW" };
export const prepareQuote: Prisma.GuideDemandWhereInput = { status: "MATCHED", confirmedAt: { not: null }, matchedOfferId: { not: null } };
export const unboundLeads: Prisma.GuideDemandWhereInput = { source: "MANUAL", buyerId: null };
export const dueQuote = (now: Date): Prisma.QuoteVersionWhereInput => ({ status: "SENT", expiresAt: { gt: now, lte: throughDays(now, 7) } });
export const openSupport: Prisma.SupportTicketWhereInput = { status: { in: ["OPEN", "IN_PROGRESS"] } };
export const refundApproval: Prisma.RefundWhereInput = { status: "REQUESTED" };
export const refundVerification: Prisma.RefundWhereInput = { status: { in: ["APPROVED", "PROCESSING", "FAILED"] } };
export const paymentIssues: Prisma.PaymentEventWhereInput = { exception: { is: { resolvedAt: null } } };
export const pendingPayment: Prisma.PaymentWhereInput = { status: "PENDING" };
