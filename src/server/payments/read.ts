import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { pageNumber } from "@/components/market/pagination";

type Query = Record<string, string | string[] | undefined>;
const limit = 15;
const queryText = (q: Query) => typeof q.q === "string" ? q.q.trim().slice(0, 100) : "";
const paging = (query: Query, total: number) => {
  const pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(pages, pageNumber(query.page));
  return { pages, page, total, skip: (page - 1) * limit, take: limit };
};

export const paymentExceptionLabels = {
  UNKNOWN_ORDER: "订单不存在", ORDER_MISMATCH: "订单身份或入账时间不符", MERCHANT_MISMATCH: "收款商户不符",
  AMOUNT_MISMATCH: "金额不符", CURRENCY_MISMATCH: "币种不符", REFERENCE_CONFLICT: "流水或通知冲突",
  DUPLICATE_PAYMENT: "不同流水重复付款", LATE_PAYMENT: "取消或过期后到账", STATUS_UNKNOWN: "支付结果未知",
};
export const procurementStatusLabels = {
  PENDING: "待采购", ON_HOLD: "待核查", PROCESSING: "处理中", PURCHASED: "已采购", FAILED: "采购失败", CANCELLED: "已取消",
};
export const holdReasonLabels = { OFFER_UNAVAILABLE: "供货或授权失效，或毛利不足", COST_INCREASED: "成本高于成交快照" };
export const providerLabels: Record<string, string> = { mock: "开发模拟", manual: "正式商户人工核验" };

const outcomeLabels = { VERIFIED: "已核验到账", EXCEPTION: "支付异常", IGNORED: "已幂等处理" };
const attemptLabels = { PENDING: "待核验", SUCCEEDED: "已核验到账", FAILED: "失败", CLOSED: "已关闭" };

export async function listPaymentActivity(query: Query) {
  const q = queryText(query);
  const view = query.view === "exceptions" || query.view === "attempts" ? query.view : "events";
  const search = { contains: q, mode: "insensitive" as const };

  if (view === "attempts") {
    const where: Prisma.PaymentWhereInput = q ? { OR: [{ externalRef: search }, { order: { number: search } }] } : {};
    const pagination = paging(query, await db.payment.count({ where }));
    const attempts = await db.payment.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: pagination.skip, take: limit,
      select: { id: true, externalRef: true, provider: true, receivedCents: true, currency: true, status: true,
        createdAt: true, order: { select: { id: true, number: true } } },
    });
    return { ...pagination, q, view, rows: attempts.map((row) => ({
      id: row.id, externalRef: row.externalRef, provider: row.provider, amountCents: row.receivedCents,
      currencyCode: row.currency, createdAt: row.createdAt, orderId: row.order.id, orderNumber: row.order.number,
      outcome: attemptLabels[row.status], reason: null, evidence: null, receiptRecorded: row.status === "SUCCEEDED",
    })) };
  }

  const where: Prisma.PaymentEventWhereInput = {
    ...(view === "exceptions" ? { exception: { is: { resolvedAt: null } } } : {}),
    OR: q ? [{ externalRef: search }, { orderNumber: search }] : undefined,
  };
  const pagination = paging(query, await db.paymentEvent.count({ where }));
  const events = await db.paymentEvent.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: pagination.skip, take: limit,
    select: { id: true, externalRef: true, provider: true, amountCents: true, currencyCode: true, createdAt: true,
      orderId: true, orderNumber: true, outcome: true, evidenceType: true, evidenceRef: true, merchantRef: true,
      receipt: { select: { id: true } }, exception: { select: { reason: true, resolvedAt: true } },
      reviewer: { select: { name: true } } },
  });
  return { ...pagination, q, view, rows: events.map((event) => ({
    id: event.id, externalRef: event.externalRef, provider: event.provider, amountCents: event.amountCents,
    currencyCode: event.currencyCode, createdAt: event.createdAt, orderId: event.orderId, orderNumber: event.orderNumber,
    outcome: outcomeLabels[event.outcome],
    reason: event.exception ? `${paymentExceptionLabels[event.exception.reason]}${event.exception.resolvedAt ? "（已核查）" : ""}` : null,
    evidence: event.evidenceRef ? `${event.evidenceType === "BANK_STATEMENT" ? "银行流水" : "商户账单"} · ${event.evidenceRef} · ${event.reviewer?.name ?? "核验员"}` : null,
    receiptRecorded: Boolean(event.receipt),
  })) };
}

export async function listProcurement(query: Query) {
  const q = queryText(query);
  const status = query.status === "PENDING" || query.status === "ON_HOLD" ? query.status : "";
  const search = { contains: q, mode: "insensitive" as const };
  const where: Prisma.ProcurementWhereInput = {
    status: status || { in: ["PENDING", "ON_HOLD"] },
    OR: q ? [{ order: { number: search } }, { order: { item: { productName: search } } }] : undefined,
  };
  const pagination = paging(query, await db.procurement.count({ where }));
  const rows = await db.procurement.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: pagination.skip, take: limit,
    select: { id: true, status: true, holdReason: true, createdAt: true,
      order: { select: { id: true, number: true, item: { select: { productName: true, skuName: true, supplierName: true, supplierOfferLabel: true } } } },
      payment: { select: { verifiedAt: true, provider: true } } },
  });
  return { ...pagination, q, status, rows };
}
