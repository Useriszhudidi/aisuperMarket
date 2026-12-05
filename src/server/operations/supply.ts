import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { pageNumber } from "@/components/market/pagination";
import { publicCategoryIds } from "@/server/catalog/categories";
import { dataScope, scopeSupply, throughDays, type DataScope, type OpsQuery } from "./filters";

export const supplyModes = { due: "即将到期", expired: "已失效", review: "待核查" } as const;
export type SupplyMode = keyof typeof supplyModes;

export async function supplyFilters(tx: Prisma.TransactionClient, scope: DataScope, now: Date, days: number): Promise<Record<SupplyMode, Prisma.SupplierOfferWhereInput>> {
  const categories = await tx.category.findMany({ select: { id: true, status: true, parentId: true, isDemo: true } });
  const active = [...publicCategoryIds(categories, scope !== "LIVE")];
  const context: Prisma.SupplierOfferWhereInput = { supplier: { status: "ACTIVE" }, sku: {
    status: "ACTIVE", product: { isPrivate: false, status: "ACTIVE", categoryId: { in: active } },
  } };
  const eligible: Prisma.SupplierOfferWhereInput = { status: "CONFIRMED", authorization: "VERIFIED",
    authorizationRef: { notIn: [""] }, costCents: { gte: 0 }, validFrom: { lte: now }, leadTime: { not: "" },
    sku: { authorization: "VERIFIED", authorizationRef: { notIn: [""] } },
  };
  const stack = (test: Prisma.SupplierOfferWhereInput): Prisma.SupplierOfferWhereInput => ({ AND: [scopeSupply(scope), context, test] });
  return {
    due: stack({ AND: [eligible, { validUntil: { gt: now, lte: throughDays(now, days) } }] }),
    expired: { AND: [scopeSupply(scope), { sku: { product: { isPrivate: false } }, status: { not: "ARCHIVED" }, OR: [
      { validUntil: { lte: now } }, { status: "PAUSED" }, { authorization: "REJECTED" },
      { status: "CONFIRMED", OR: [{ supplier: { status: { not: "ACTIVE" } } },
        { sku: { OR: [{ status: { not: "ACTIVE" } }, { authorization: "REJECTED" },
          { product: { OR: [{ status: { not: "ACTIVE" } }, { categoryId: { notIn: active } }] } }] } }] },
    ] }] },
    review: stack({ status: { in: ["DRAFT", "CONFIRMED"] }, authorization: { not: "REJECTED" },
      sku: { authorization: { not: "REJECTED" } }, AND: [
      { OR: [{ validUntil: null }, { validUntil: { gt: now } }] },
      { OR: [{ status: "DRAFT" }, { authorization: { not: "VERIFIED" } }, { authorizationRef: null }, { authorizationRef: "" },
        { costCents: null }, { validFrom: null }, { validFrom: { gt: now } }, { validUntil: null }, { leadTime: "" },
        { sku: { OR: [{ authorization: { not: "VERIFIED" } }, { authorizationRef: null }, { authorizationRef: "" }] } }] },
    ] }),
  };
}

export async function listSupply(query: OpsQuery, now = new Date()) {
  const scope = dataScope({ scope: query.scope === "DEMO" ? "DEMO" : "LIVE" });
  const mode: SupplyMode = query.state === "expired" || query.state === "review" ? query.state : "due";
  const days = query.days === "14" ? 14 : query.days === "30" ? 30 : 7;
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const search = { contains: q, mode: "insensitive" as const };
  return db.$transaction(async (tx) => {
    const filters = await supplyFilters(tx, scope, now, days);
    const where = { AND: [filters[mode], q ? { OR: [{ label: search }, { supplier: { name: search } }, { sku: { name: search } }] } : {}] };
    const total = await tx.supplierOffer.count({ where });
    const pages = Math.max(1, Math.ceil(total / 12));
    const page = Math.min(pages, pageNumber(query.page));
    const rows = await tx.supplierOffer.findMany({ where, orderBy: [{ validUntil: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      skip: (page - 1) * 12, take: 12, select: { id: true, label: true, validFrom: true, validUntil: true, status: true, authorization: true,
        supplier: { select: { name: true, isDemo: true } }, sku: { select: { name: true, authorization: true,
          product: { select: { name: true, isDemo: true, category: { select: { isDemo: true } } } } } } } });
    return { scope, mode, days, q, total, page, pages, rows };
  }, { isolationLevel: "RepeatableRead" });
}
