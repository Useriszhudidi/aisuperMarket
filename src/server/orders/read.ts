import { awaitingQuotePayment, dataScope, scopeOrder } from "@/server/operations/filters";
import { retainedWork } from "@/lib/operations";
import type { Prisma } from "@prisma/client";
import { frozenRefunds } from "@/server/fulfillment/transaction";
import { db } from "@/lib/db";
import { cancelReason, orderState, orderStates, type OrderState } from "@/lib/orders/state";
import { pageNumber } from "@/components/market/pagination";

const publicItem = {
  skuId: true, quantity: true, productName: true, productSlug: true, skuCode: true, skuName: true,
  billingKind: true, billingLabel: true, unitPriceCents: true, currency: true,
  deliveryKind: true, delivery: true, timing: true, limits: true, refundTerms: true, refundPolicyVersion: true, acceptanceCriteria: true,
} satisfies Prisma.OrderItemSelect;

const common = {
  id: true, number: true, currency: true, totalCents: true, status: true,
  createdAt: true, expiresAt: true, cancelledAt: true, cancelReason: true,
  refunds: { where: { status: { in: [...frozenRefunds] } }, take: 1, select: { status: true } },
  procurement: { select: { status: true, spends: { where: { exception: true }, take: 1, select: { id: true } }, attempts: { where: { status: "UNKNOWN" }, take: 1, select: { status: true } } } },
  delivery: { select: { status: true } },
  paymentExceptions: { where: { resolvedAt: null }, select: { id: true } },
  weChatIntent: { select: { status: true, cancelRequestedAt: true } },
  payments: { where: { status: { in: ["PENDING", "SUCCEEDED"] } }, select: { status: true, provider: true } },
} satisfies Prisma.OrderSelect;

const publicOrder = { ...common, item: { select: publicItem } } satisfies Prisma.OrderSelect;
const staffOrder = {
  ...common, buyer: { select: { name: true } },
  item: { select: {
    ...publicItem, estimatedCostCents: true, supplierName: true, supplierOfferLabel: true,
    supplyLeadTime: true, supplyValidUntil: true,
  } },
} satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof publicOrder }>;
type SummaryRow = Pick<OrderRow, "id" | "number" | "currency" | "totalCents" | "status" | "createdAt" | "expiresAt" | "payments" | "paymentExceptions" | "weChatIntent" | "procurement" | "delivery" | "refunds"> &
  { item: { productName: string; skuName: string } | null; buyer?: { name: string } };
type Scope = { buyerId: string } | { staff: true };
type Query = Record<string, string | string[] | undefined>;

const paid = { status: "SUCCEEDED" } as const;
const pending = { status: "PENDING" } as const;

function stateFilter(state: OrderState | "", now: Date): Prisma.OrderWhereInput {
  const spendClear = { procurement: { isNot: { spends: { some: { exception: true } } } } };
  const noRefund = { refunds: { none: { status: { in: [...frozenRefunds] } } } };
  const clear = { ...noRefund, paymentExceptions: { none: { resolvedAt: null } } };
  switch (state) {
    case "REFUNDED": return { refunds: { some: { status: "SUCCEEDED" } } };
    case "REFUND_PENDING": return { refunds: { some: { status: { in: ["REQUESTED","APPROVED","PROCESSING","FAILED"] } } } };
    case "PAYMENT_EXCEPTION": return { ...noRefund, paymentExceptions: { some: { resolvedAt: null } } };
    case "CANCELLED": return { ...clear, status: "CANCELLED" };
    case "COMPLETED": return { ...clear, status: "COMPLETED" };
    case "PAID": return { ...clear, ...spendClear, status: "OPEN", payments: { some: paid },
      OR: [{ procurement: null }, { procurement: { status: { in: ["PENDING", "CANCELLED"] } } }] };
    case "PAID_ON_HOLD": return { ...clear, status: "OPEN", payments: { some: paid }, OR: [
      { procurement: { status: { in: ["ON_HOLD", "FAILED"] } } },
      { procurement: { spends: { some: { exception: true } } } },
      { procurement: { status: "PROCESSING", attempts: { some: { status: "UNKNOWN" } } } },
    ] };
    case "PROCUREMENT_IN_PROGRESS": return { ...clear, status: "OPEN", payments: { some: paid },
      procurement: { status: "PROCESSING", spends: { none: { exception: true } }, attempts: { none: { status: "UNKNOWN" } } } };
    case "AWAITING_DELIVERY": return { ...clear, status: "OPEN", payments: { some: paid },
      procurement: { status: "PURCHASED", spends: { none: { exception: true } } }, OR: [{ delivery: null }, { delivery: { status: "PENDING" } }] };
    case "AWAITING_ACCEPTANCE": return { ...clear, status: "OPEN", payments: { some: paid },
      procurement: { status: "PURCHASED", spends: { none: { exception: true } } }, delivery: { status: "DELIVERED" } };
    case "PAYMENT_PENDING": return { ...clear, status: "OPEN", payments: { some: pending, none: paid } };
    case "AWAITING_PAYMENT":
    case "EXPIRED": return {
      ...clear, status: "OPEN", expiresAt: state === "EXPIRED" ? { lte: now } : { gt: now },
      payments: { none: { status: { in: ["PENDING", "SUCCEEDED"] } } },
    };
    default: return {};
  }
}

function present<T extends SummaryRow>({ status, payments, paymentExceptions, weChatIntent, procurement, delivery, refunds, ...fields }: T, now: Date) {
  const source = { status, payments, paymentExceptions, procurement, delivery, refunds, expiresAt: fields.expiresAt };
  const state = orderState(source, now);
  return { ...fields, state, weChatClosing: Boolean(weChatIntent?.cancelRequestedAt && state === "PAYMENT_PENDING"),
    simulated: payments.some(({ provider }) => ["mock", "wechat_test"].includes(provider)),
    canCancel: cancelReason(source, now) !== null ||
      (state === "PAYMENT_PENDING" && weChatIntent && !weChatIntent.cancelRequestedAt) };
}

export async function listOrders(scope: Scope, query: Query, now = new Date()) {
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const state = orderStates.find((value) => value === query.status) ?? "";
  const filter = { contains: q, mode: "insensitive" as const };
  const staff = "staff" in scope;
  const where: Prisma.OrderWhereInput = {
    AND: [stateFilter(state, now), staff ? scopeOrder(dataScope(query)) : {},
      staff && query.work === "awaitingQuotePayment" ? awaitingQuotePayment(now) : {}],
    buyerId: "buyerId" in scope ? scope.buyerId : undefined,
    OR: q ? [
      { number: filter }, { item: { productName: filter } }, { item: { skuName: filter } },
      ...(staff ? [{ buyer: { name: filter } }] : []),
    ] : undefined,
  };

  return db.$transaction(async (tx) => {
    const pageSize = 12;
    const total = await tx.order.count({ where });
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pages, pageNumber(query.page));
    const args = { where, orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }], skip: (page - 1) * pageSize, take: pageSize };
    const select = {
      id: true, number: true, totalCents: true, currency: true, status: true, createdAt: true, expiresAt: true,
      payments: common.payments, weChatIntent: common.weChatIntent, paymentExceptions: common.paymentExceptions, procurement: common.procurement, delivery: common.delivery, refunds: common.refunds, item: { select: { productName: true, skuName: true } },
    } satisfies Prisma.OrderSelect;
    const rows: SummaryRow[] = staff
      ? await tx.order.findMany({ ...args, select: { ...select, buyer: staffOrder.buyer } })
      : await tx.order.findMany({ ...args, select });
    return { total, pages, page, q, state, filters: staff ? retainedWork(query) : {}, rows: rows.map((row) => present(row, now)) };
  }, { isolationLevel: "RepeatableRead" });
}

export async function findOwnedOrder(buyerId: string, id: string) {
  const row = await db.order.findUnique({ where: { id, buyerId }, select: publicOrder });
  return row ? present(row, new Date()) : null;
}

export async function findStaffOrder(id: string) {
  const row = await db.order.findFirst({ where: { id, ...scopeOrder(dataScope({})) }, select: staffOrder });
  return row ? present(row, new Date()) : null;
}
