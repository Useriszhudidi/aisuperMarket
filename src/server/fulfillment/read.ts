import { dataScope, lateDelivery, pendingDelivery, pendingProcurement, procurementReview, scopeOrder, scopeProcurement, unknownProcurement } from "@/server/operations/filters";
import { retainedWork } from "@/lib/operations";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { pageNumber } from "@/components/market/pagination";
import { procurementStatusLabels } from "@/lib/fulfillment/labels";
import { frozenRefunds } from "./transaction";

type Query = Record<string, string | string[] | undefined>;
const limit = 15;
const queryText = (query: Query) => typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
const scope = env.NODE_ENV === "production" ? { provider: { notIn: ["mock", "wechat_test"] } } : {};
const expenseReview = { spends: { some: { exception: true } } } as const;
const paid = { status: "SUCCEEDED", ...scope } as const;
const orderSummary = {
  id: true, number: true, status: true,
  item: { select: { productName: true, skuName: true, skuId: true, estimatedCostCents: true, deliveryKind: true, supplierOfferId: true, sku: { select: { sourceSkuId: true } } } },
} satisfies Prisma.OrderSelect;

function paging(query: Query, total: number) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(pages, pageNumber(query.page));
  return { pages, page, total, skip: (page - 1) * limit, take: limit };
}

export async function listProcurement(query: Query) {
  const q = queryText(query);
  const status = Object.keys(procurementStatusLabels).find((key) => key === query.status) as keyof typeof procurementStatusLabels | undefined;
  const search = { contains: q, mode: "insensitive" as const };
  const where: Prisma.ProcurementWhereInput = {
    payment: scope,
    AND: [scopeProcurement(dataScope(query)), query.work === "unknownProcurement" ? unknownProcurement :
      query.work === "procurementReview" ? procurementReview : query.work === "pendingProcurement" ? pendingProcurement : {},
      status === "ON_HOLD" ? { OR: [{ status }, unknownProcurement, expenseReview] }
        : status === "PROCESSING" ? { status, NOT: [unknownProcurement, expenseReview] }
        : status ? { status, NOT: expenseReview } : {},
      q ? { OR: [{ order: { number: search } }, { order: { item: { productName: search } } }] } : {},
    ],
  };
  const page = paging(query, await db.procurement.count({ where }));
  const rows = await db.procurement.findMany({
    where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: limit,
    select: { id: true, status: true, holdReason: true, actualCostCents: true, purchasedAt: true,
      order: { select: orderSummary },
      supplierOffer: { select: { label: true, supplier: { select: { name: true } } } },
      payment: { select: { verifiedAt: true, provider: true } },
      spends: { where: { exception: true }, select: { id: true }, take: 1 },
      attempts: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, operator: { select: { name: true } } } },
    },
  });
  return { ...page, q, status, rows, filters: retainedWork(query) };
}

export async function procurementDetail(id: string) {
  const row = await db.procurement.findFirst({ where: { id, payment: scope, ...scopeProcurement(dataScope({})) }, select: {
    id: true, supplierOfferId: true, status: true, actualCostCents: true, holdReason: true, purchasedAt: true, createdAt: true,
    order: { select: { ...orderSummary, recipient: { select: { confirmedAt: true } },
      refunds: { where: { status: { in: [...frozenRefunds] } }, select: { status: true } },
      funds: { orderBy: { verifiedAt: "desc" }, take: 1, select: { settledCents: true, confirmedCents: true, refundReserveCents: true, expiresAt: true } },
    } },
    payment: { select: { provider: true, verifiedAt: true, receipt: { select: { merchantRef: true, externalRef: true } } } },
    spends: { orderBy: { createdAt: "asc" }, select: {
      id: true, amountCents: true, externalOrderRef: true, evidenceRef: true, simulated: true, exception: true, occurredAt: true, createdAt: true,
      actor: { select: { name: true } },
    } },
    attempts: { orderBy: { createdAt: "desc" }, select: {
      id: true, operatorId: true, operator: { select: { name: true } }, reviewer: { select: { name: true } },
      supplierName: true, offerLabel: true, plannedCostCents: true, actualCostCents: true, selfFulfilled: true, simulated: true,
      status: true, externalOrderRef: true, evidenceRef: true, reason: true, eta: true, endedAt: true, createdAt: true,
      reservation: { select: { amountCents: true, expiresAt: true, status: true } },
    } },
  } });
  if (!row?.order.item) return null;
  const [offers, history, settlements] = await Promise.all([
    db.supplierOffer.findMany({ where: {
      skuId: row.order.item.sku.sourceSkuId ?? row.order.item.skuId,
      OR: [{ id: row.supplierOfferId }, { status: "CONFIRMED", supplier: { status: "ACTIVE", ...(["mock", "wechat_test"].includes(row.payment.provider) ? {} : { isDemo: false }) } }],
    }, select: { id: true, label: true, costCents: true, supplier: { select: { name: true } } }, orderBy: { label: "asc" } }),
    db.auditLog.findMany({ where: { entity: "procurement", entityId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, action: true, createdAt: true, actor: { select: { name: true } } } }),
    row.payment.receipt && ["wechat", "wechat_test"].includes(row.payment.provider) ? db.weChatBillRow.findMany({
      where: { kind: "SETTLED", originalRef: row.payment.receipt.externalRef, totalCents: { gt: 0 }, currencyCode: "CNY",
        bill: { kind: "BASIC", merchantRef: row.payment.receipt.merchantRef, isolated: row.payment.provider === "wechat_test", current: true } },
      take: 2, select: { totalCents: true },
    }) : Promise.resolve([]),
  ]);
  const payment = { provider: row.payment.provider, verifiedAt: row.payment.verifiedAt };
  return { ...row, payment, offers, history, channelSettledCents: settlements.length === 1 ? settlements[0].totalCents : null };
}

const clientVersion = {
  id: true, version: true, event: true, summary: true, instructions: true, expiresAt: true,
  carrier: true, trackingRef: true, secretKind: true, occurredAt: true,
} satisfies Prisma.DeliveryVersionSelect;

export async function listDeliveries(query: Query, now = new Date()) {
  const q = queryText(query);
  const status = ["PENDING", "DELIVERED", "ACCEPTED"].find((value) => value === query.status) as "PENDING" | "DELIVERED" | "ACCEPTED" | undefined;
  const find = { contains: q, mode: "insensitive" as const };
  const where: Prisma.OrderWhereInput = {
    procurement: { status: "PURCHASED" }, payments: { some: paid },
    AND: [scopeOrder(dataScope(query)), query.work === "lateDelivery" ? lateDelivery(now) : query.work === "pendingDelivery" ? pendingDelivery : {},
      status === "PENDING" ? { OR: [{ delivery: null }, { delivery: { status } }] } : status ? { delivery: { status } } : {},
      q ? { OR: [{ number: find }, { item: { productName: find } }] } : {},
    ],
  };
  const page = paging(query, await db.order.count({ where }));
  const rows = await db.order.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: limit,
    select: { ...orderSummary, procurement: { select: { purchasedAt: true,
      attempts: { where: { status: "PURCHASED", eta: { not: null } }, orderBy: [{ endedAt: "desc" }, { id: "desc" }], take: 1, select: { eta: true } },
    } }, payments: { where: paid, select: { provider: true } },
      delivery: { select: { status: true, deliveredAt: true, acceptedAt: true } } } });
  return { ...page, q, status, rows, filters: retainedWork(query) };
}

export function deliveryDetail(orderId: string) {
  return db.order.findFirst({ where: { id: orderId, ...scopeOrder(dataScope({})), payments: { some: paid }, procurement: { status: "PURCHASED" } },
    select: { ...orderSummary, payments: { where: paid, select: { provider: true } },
      procurement: { select: { spends: { where: { exception: true }, take: 1, select: { id: true } } } },
      refunds: { where: { status: { in: [...frozenRefunds] } }, select: { status: true } },
      delivery: { select: { status: true, acceptedAt: true,
        versions: { orderBy: { version: "desc" },
          select: { ...clientVersion, evidenceRef: true, actor: { select: { name: true } } } } } },
    },
  });
}

export function ownedFulfillment(buyerId: string, id: string) {
  return db.order.findFirst({ where: { id, buyerId }, select: {
    id: true, status: true, item: { select: { deliveryKind: true } }, recipient: { select: { confirmedAt: true } },
    payments: { where: paid, select: { verifiedAt: true, provider: true } },
    procurement: { select: { status: true, purchasedAt: true, spends: { where: { exception: true }, take: 1, select: { id: true } }, _count: { select: { attempts: true } },
      attempts: { where: { status: "UNKNOWN" }, take: 1, select: { status: true } } } },
    refunds: { where: { status: { in: [...frozenRefunds] } }, select: { status: true, ticketId: true } },
    delivery: { select: { status: true, deliveredAt: true, acceptedAt: true,
      versions: { orderBy: { version: "desc" }, select: clientVersion } } },
  } });
}
