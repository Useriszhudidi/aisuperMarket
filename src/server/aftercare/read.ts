import { dataScope, openSupport, refundApproval, refundVerification, scopeOrder, scopeRefund, scopeSupport } from "@/server/operations/filters";
import { retainedWork } from "@/lib/operations";
import type { Prisma, Role } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { pageNumber } from "@/components/market/pagination";
import { refundStatuses, supportStatuses } from "@/lib/aftercare/validation";
import { canViewPayments } from "@/server/payments/config";
import { orderFinance } from "./ledger";

type Query = Record<string, string | string[] | undefined>;
type SupportScope = { buyerId: string } | { staff: Role };
const pageSize = 12;
const source = env.NODE_ENV === "production" ? { simulated: false as const } : {};
const receiptScope = env.NODE_ENV === "production" ? { provider: { notIn: ["mock", "wechat_test"] } } : {};
const qValue = (query: Query) => typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
function paging(query: Query, total: number) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, pageNumber(query.page));
  return { pages, page, total, skip: (page - 1) * pageSize, take: pageSize };
}
const supportAccess = (viewer: SupportScope): Prisma.SupportTicketWhereInput => ({
  ...("buyerId" in viewer ? { buyerId: viewer.buyerId } : viewer.staff === "FINANCE" ? { kind: "REFUND" } : {}),
  ...scopeSupport(dataScope({})),
});
const orderRef = { id: true, number: true, item: { select: { productName: true, skuName: true } } } satisfies Prisma.OrderSelect;
const publicRefund = {
  id: true, status: true, amountCents: true, simulated: true, reason: true, createdAt: true,
  events: { where: { status: { not: null } }, select: { id: true, status: true, publicNote: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
} satisfies Prisma.RefundSelect;

export async function listSupport(viewer: SupportScope, query: Query) {
  const q = qValue(query);
  const status = supportStatuses.find((entry) => entry === query.status);
  const match = { contains: q, mode: "insensitive" as const };
  const where: Prisma.SupportTicketWhereInput = {
    status, AND: [supportAccess(viewer), "staff" in viewer ? scopeSupport(dataScope(query)) : {},
      "staff" in viewer && query.work === "openSupport" ? openSupport : {}, q ? { OR: [{ subject: match }, { order: { number: match } }] } : {}],
  };
  const pagination = paging(query, await db.supportTicket.count({ where }));
  const rows = await db.supportTicket.findMany({ where, skip: pagination.skip, take: pageSize, orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: { id: true, subject: true, kind: true, status: true, updatedAt: true, order: { select: orderRef },
      assigned: { select: { name: true } }, refund: { select: { id: true, simulated: true, status: true } } } });
  return { ...pagination, rows, q, status, filters: "staff" in viewer ? retainedWork(query) : {} };
}

export function supportDetail(viewer: SupportScope, id: string) {
  const financial = "staff" in viewer && viewer.staff === "FINANCE";
  return db.supportTicket.findFirst({ where: { id, ...supportAccess(viewer) },
    select: { id: true, kind: true, subject: true, status: true, order: { select: orderRef }, createdAt: true, assignedId: true,
      refund: { select: publicRefund }, events: { select: { id: true, status: true, createdAt: true }, orderBy: { createdAt: "asc" } },
      messages: financial ? undefined : { select: { id: true, fromBuyer: true, body: true, createdAt: true }, orderBy: { createdAt: "asc" } },
    },
  }).then((row) => row && ({ ...row, messages: row.messages ?? [] }));
}

export async function supportOrders(buyerId: string, selected?: string) {
  const [rows, chosen] = await Promise.all([
    db.order.findMany({ where: { buyerId }, select: orderRef, orderBy: { createdAt: "desc" }, take: 20 }),
    selected ? db.order.findFirst({ where: { id: selected, buyerId }, select: orderRef }) : null,
  ]);
  return chosen && !rows.some(({ id }) => id === chosen.id) ? [chosen, ...rows] : rows;
}

export async function listRefunds(query: Query) {
  const q = qValue(query);
  const status = refundStatuses.find((entry) => entry === query.status);
  const match = { contains: q, mode: "insensitive" as const };
  const where: Prisma.RefundWhereInput = { ...source, status, AND: [scopeRefund(dataScope(query)),
    query.work === "refundApproval" ? refundApproval : query.work === "refundVerification" ? refundVerification : {}], OR: q ? [{ order: { number: match } }, { ticket: { subject: match } }] : undefined };
  const pagination = paging(query, await db.refund.count({ where }));
  const rows = await db.refund.findMany({ where, skip: pagination.skip, take: pageSize, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true, amountCents: true, reason: true, simulated: true, createdAt: true, order: { select: {
      ...orderRef, procurement: { select: { status: true } },
    } } } });
  return { ...pagination, rows, q, status, filters: retainedWork(query) };
}

export async function refundDetail(role: Role, id: string) {
  const financial = canViewPayments(role);
  const record = await db.refund.findFirst({ where: { id, ...source, ...scopeRefund(dataScope({})) }, select: {
    ...publicRefund, ticketId: true, procurementConflictAt: true, order: { select: {
      ...orderRef, status: true, procurement: { select: { status: true } },
    } },

  } });
  if (!record) return null;
  const channel = financial ? await db.refund.findUnique({ where: { id }, select: {
    paymentReceipt: { select: { id: true, provider: true, merchantRef: true, externalRef: true,
      feeEntries: { select: { id: true, kind: true, amountCents: true, externalRef: true, evidenceRef: true, occurredAt: true } } } },
    attempts: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { requestKey: true, status: true, provider: true, createdAt: true } },
  } }) : null;
  const internal = await db.refundEvent.findMany({ where: { refundId: id, ...(financial ? {} : { action: "SUGGEST" }) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, action: true, status: true, internalNote: true,
      publicNote: true, outcome: true, issue: true, evidenceRef: true, createdAt: true, actor: { select: { name: true } } } });
  const accounting = financial ? await orderFinance(record.order.id, record.simulated) : null;
  const spends = financial ? await db.procurementSpend.findMany({ where: { procurement: { orderId: record.order.id }, simulated: record.simulated },
    include: { supplier: { select: { name: true } }, recoveries: { orderBy: { receivedAt: "desc" } } }, orderBy: { createdAt: "asc" },
  }) : [];
  const transfers = financial ? await db.refundTransfer.findMany({ where: { refundId: id },
    select: { id: true, externalRef: true, originalExternalRef: true, amountCents: true, currencyCode: true, credited: true, occurredAt: true },
  }) : [];
  return { ...record, internal, accounting, spends, transfers, attempts: channel?.attempts ?? [], paymentReceipt: channel?.paymentReceipt ?? null };
}

export async function listAbnormalReceipts(query: Query) {
  const q = qValue(query);
  const filter = { contains: q, mode: "insensitive" as const };
  const where: Prisma.PaymentReceiptWhereInput = { ...receiptScope, paymentId: null, firstEvent: { outcome: "EXCEPTION" },
    ...(env.NODE_ENV === "production" ? { NOT: { firstEvent: { order: { NOT: scopeOrder("LIVE") } } } } : {}),
    OR: q ? [{ externalRef: filter }, { firstEvent: { orderNumber: filter } }] : undefined };
  const page = paging(query, await db.paymentReceipt.count({ where }));
  const rows = await db.paymentReceipt.findMany({ where, skip: page.skip, take: pageSize, orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    select: { id: true, provider: true, externalRef: true, amountCents: true, currencyCode: true, receivedAt: true,
      firstEvent: { select: { orderNumber: true, exception: { select: { reason: true } } } },
      reviews: { orderBy: { createdAt: "desc" }, take: 5, select: { id: true, createdAt: true, note: true, evidenceRef: true } } } });
  return { ...page, rows, q };
}
