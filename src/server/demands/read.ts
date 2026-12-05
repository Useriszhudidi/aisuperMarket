import { dataScope, dueQuote, newDemand, prepareQuote, scopeDemand, scopeQuote, unboundLeads } from "@/server/operations/filters";
import { retainedWork } from "@/lib/operations";
import type { Prisma } from "@prisma/client";
import { pageNumber } from "@/components/market/pagination";
import { db } from "@/lib/db";
import { demandSources, demandStatuses, quoteStatuses } from "@/lib/demands/labels";
import { quoteConfirmation, quoteState, quoteTermsSelect } from "./quotes";

export type DemandQuery = Record<string, string | string[] | undefined>;
const pageSize = 12;
const stringParam = (value: DemandQuery[string]) => typeof value === "string" ? value.trim() : "";
const contains = (q: string): Prisma.StringFilter => ({ contains: q, mode: "insensitive" });

const publicDemand = {
  id: true, description: true, source: true, status: true, updatedAt: true, createdAt: true,
  budgetMinCents: true, budgetCents: true, scenario: true, deliveryKind: true, restrictions: true, deliveryRequirements: true,
  confirmedAt: true, inquirySku: { select: { name: true, product: { select: { name: true } } } },
} as const;

const linkedOrder = { id: true, number: true, status: true, expiresAt: true,
  payments: { where: { status: { in: ["PENDING", "SUCCEEDED"] } },
    select: { status: true, provider: true, verifiedAt: true } },
} satisfies Prisma.OrderSelect;
const quotation = { ...quoteTermsSelect, order: { select: linkedOrder } } as const;
const timeline = { id: true, action: true, note: true, createdAt: true } as const;
const offerFields = {
  id: true, label: true, costCents: true, validUntil: true, supplier: { select: { name: true } },
  sku: { select: { name: true, product: { select: { name: true } } } },
} as const;

export async function listDemands(query: DemandQuery, buyerId?: string) {
  const q = stringParam(query.q).slice(0, 100);
  const status = Object.keys(demandStatuses).find((key) => key === stringParam(query.status)) as keyof typeof demandStatuses | undefined;
  const source = Object.keys(demandSources).find((key) => key === stringParam(query.source)) as keyof typeof demandSources | undefined;
  const matchingDescription = { description: contains(q) };
  const where: Prisma.GuideDemandWhereInput = {
    buyerId, status, source,
    AND: buyerId ? [] : [scopeDemand(dataScope(query)), query.work === "newDemand" ? newDemand :
      query.work === "prepareQuote" ? prepareQuote : query.work === "unboundLeads" ? unboundLeads : {}],
    OR: q ? (buyerId ? [matchingDescription] : [matchingDescription, { buyer: { name: contains(q) } }, { id: q }]) : undefined,
  };
  const total = await db.guideDemand.count({ where });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageNumber(query.page), pages);
  const rows = await db.guideDemand.findMany({
    where, take: pageSize, skip: (page - 1) * pageSize, orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: { id: true, description: true, status: true, source: true, updatedAt: true },
  });
  return { q, status, source, rows, page, pages, total, filters: buyerId ? {} : retainedWork(query) };
}

export function customerDemand(buyerId: string, id: string) {
  return db.guideDemand.findUnique({ where: { id, buyerId }, select: {
    ...publicDemand,
    events: { where: { internal: false }, select: timeline, orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
    quote: { select: { versions: { where: { sentAt: { not: null } }, select: quotation, orderBy: { number: "desc" } } } },
  } });
}

export function staffDemand(id: string) {
  return db.guideDemand.findFirst({ where: { id, ...scopeDemand(dataScope({})) }, select: {
    ...publicDemand, legalRef: true, buyer: { select: { id: true, name: true } },
    assignee: { select: { id: true, name: true } }, matchedOffer: { select: offerFields },
    events: { select: { ...timeline, internal: true, actor: { select: { name: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
    quote: { select: { versions: { orderBy: { number: "desc" }, select: { ...quotation,
      estimatedCostCents: true, supplierName: true, offerLabel: true,
    } } } },
  } });
}

export async function supplierOptions(query: DemandQuery) {
  const q = stringParam(query.offer).slice(0, 100);
  return db.supplierOffer.findMany({ where: { status: "CONFIRMED", validUntil: { gt: new Date() }, authorization: "VERIFIED",
    costCents: { not: null }, supplier: { status: "ACTIVE" }, sku: { status: "ACTIVE", product: { status: "ACTIVE", isPrivate: false } },
    OR: q ? [{ label: contains(q) }, { supplier: { name: contains(q) } }, { sku: { product: { name: contains(q) } } }, { id: q }] : undefined,
  }, orderBy: [{ label: "asc" }, { id: "asc" }], take: 50, select: offerFields });
}

export async function ownedQuote(buyerId: string, id: string) {
  const row = await db.quoteVersion.findFirst({ where: { id, sentAt: { not: null }, quote: { demand: { buyerId } } },
    select: { ...quotation, quote: { select: { demandId: true } } },
  });
  if (!row) return null;
  const status = quoteState(row.status, row.expiresAt);
  return { ...row, status, confirmation: status === "SENT" ? quoteConfirmation(buyerId, row) : null };
}

export async function listQuotes(query: DemandQuery, now = new Date()) {
  const q = stringParam(query.q).slice(0, 100);
  const status = Object.keys(quoteStatuses).find((key) => key === stringParam(query.status)) as keyof typeof quoteStatuses | undefined;
  const byStatus: Prisma.QuoteVersionWhereInput = status === "EXPIRED" ? { OR: [{ status }, { status: "SENT", expiresAt: { lte: now } }] }
    : status === "SENT" ? { status, expiresAt: { gt: now } } : { status };
  const where: Prisma.QuoteVersionWhereInput = { AND: [byStatus, scopeQuote(dataScope(query)), query.work === "dueQuote" ? dueQuote(now) : {}, { OR: q ? [
    { title: contains(q) }, { quote: { demand: { buyer: { name: contains(q) } } } }, { id: q },
  ] : undefined }] };
  const total = await db.quoteVersion.count({ where });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageNumber(query.page), pages);
  const rows = await db.quoteVersion.findMany({ where, take: pageSize, skip: (page - 1) * pageSize,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { ...quotation, quote: { select: { demandId: true } } },
  });
  return { q, status, rows, page, pages, total, filters: retainedWork(query) };
}
