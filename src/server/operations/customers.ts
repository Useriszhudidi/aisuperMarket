import { createHash } from "node:crypto";
import type { Prisma, Role } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { canManageCatalog } from "@/lib/auth/permissions";
import { pageNumber } from "@/components/market/pagination";
import { privacyRisk } from "@/lib/guide/rules";
import { dataScope, scopeDemand, scopeOrder, scopeQuote, scopeSupport, type OpsQuery } from "./filters";

export const followupInput = z.strictObject({
  requestId: z.uuid(), note: z.string().trim().min(2).max(800),
  purpose: z.enum(["PERSONAL", "BUSINESS"]).nullable(),
  nextFollowupAt: z.iso.datetime({ offset: true }).nullable(),
  ownerId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional(),
});
const pageSize = 12;

function requireCustomerAccess(role: Role) {
  if (!canManageCatalog(role)) throw new HttpError(403, "无权处理客户资料。");
}

function customerScope(query: OpsQuery): Prisma.UserWhereInput {
  const scope = dataScope(query);
  return { role: "CUSTOMER", isDemo: scope === "ALL" ? undefined : scope === "DEMO" };
}
const maskedEmail = (email: string) => {
  const [user, host] = email.split("@");
  return host ? `${user.slice(0, 1)}***@${host.slice(0, 1)}***` : "—";
};
const customerIdentity = { id: true, name: true, email: true, isDemo: true, status: true } as const;

export async function listCustomers(role: Role, query: OpsQuery) {
  requireCustomerAccess(role);
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const scope = dataScope({ scope: query.scope === "DEMO" ? "DEMO" : "LIVE" });
  const visibleOrders = scopeOrder(scope);
  const visibleDemands = scopeDemand(scope);
  const where: Prisma.UserWhereInput = { ...customerScope({ scope }),
    OR: q ? [{ name: { contains: q, mode: "insensitive" } }, { id: q }] : undefined,
  };
  return db.$transaction(async (tx) => {
    const total = await tx.user.count({ where });
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pages, pageNumber(query.page));
    const paid = { status: "SUCCEEDED" } as const;
    const rows = await tx.user.findMany({ where, take: pageSize, skip: (page - 1) * pageSize,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }], select: {
        ...customerIdentity,
        _count: { select: { guideDemands: { where: visibleDemands }, orders: { where: { ...visibleOrders, payments: { some: paid } } } } },
        orders: { where: { ...visibleOrders, payments: { some: paid } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1,
          select: { id: true, payments: { where: paid, take: 1, select: { verifiedAt: true } } } },
        customerOperations: { select: { owner: { select: { name: true } }, purpose: true, nextFollowupAt: true,
          followups: { take: 1, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { createdAt: true } } } },
      },
    });
    const ids = rows.map(({ id }) => id);
    const quoteFilter = scopeQuote(scope);
    const quotes = ids.length ? await tx.guideDemand.groupBy({ by: ["buyerId"], where: { buyerId: { in: ids },
      quote: { versions: { some: { sentAt: { not: null }, ...quoteFilter } } },
    }, _count: { _all: true } }) : [];
    const counts = new Map(quotes.map((row) => [row.buyerId, row._count._all]));
    return { total, page, pages, q, scope, rows: rows.map(({ email, ...row }) =>
      ({ ...row, emailLabel: maskedEmail(email), quoteCount: counts.get(row.id) ?? 0 })) };
  }, { isolationLevel: "RepeatableRead" });
}

export async function customerDetail(role: Role, id: string) {
  requireCustomerAccess(role);
  const scope = dataScope({});
  const row = await db.user.findFirst({ where: { id, ...customerScope({}) }, select: {
    ...customerIdentity,
    customerOperations: { select: { ownerId: true, owner: { select: { name: true } }, purpose: true, nextFollowupAt: true,
      followups: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 20,
        select: { id: true, note: true, createdAt: true, actor: { select: { name: true } } } } } },
    guideDemands: { where: scopeDemand(scope), orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 10,
      select: { id: true, description: true, source: true, status: true, updatedAt: true } },
    orders: { where: scopeOrder(scope), orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 10,
      select: { id: true, number: true, status: true, createdAt: true, payments: {
        where: { status: "SUCCEEDED" }, select: { provider: true, verifiedAt: true },
      } } },
    supportTickets: { where: scopeSupport(scope), orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 10,
      select: { id: true, subject: true, status: true, updatedAt: true } },
  } });
  if (!row) return null;
  const { email, ...customer } = row;
  return { ...customer, emailLabel: maskedEmail(email) };
}

export function customerOwners(role: Role) {
  if (role !== "ADMIN") throw new HttpError(403, "无权分配客户负责人。");
  return db.user.findMany({ where: { role: { in: ["OPS", "ADMIN"] }, status: "ACTIVE",
    ...(dataScope({}) === "LIVE" ? { isDemo: false } : {}) },
    orderBy: [{ name: "asc" }, { id: "asc" }], select: { id: true, name: true } });
}

export async function recordCustomerFollowup(actorId: string, id: string, input: z.infer<typeof followupInput>) {
  if (privacyRisk(input.note)) throw new HttpError(400, "请移除联系方式、凭证或其他敏感信息。");
  return db.$transaction(async (tx) => {
    const actor = await tx.user.findFirst({ where: { id: actorId, status: "ACTIVE",
      ...(dataScope({}) === "LIVE" ? { isDemo: false } : {}) }, select: { role: true } });
    if (!actor) throw new HttpError(403, "无权处理客户资料。");
    requireCustomerAccess(actor.role);
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ${id} AND role = 'CUSTOMER' FOR UPDATE`;
    if (!locked.length || !await tx.user.findFirst({ where: { id, ...customerScope({}) }, select: { id: true } })) {
      throw new HttpError(404, "客户不存在。");
    }
    const existing = await tx.customerOperations.findUnique({ where: { customerId: id }, select: { ownerId: true } });
    if (existing && existing.ownerId !== actorId && actor.role !== "ADMIN") throw new HttpError(403, "请由客户负责人或管理员记录跟进。");
    if (input.ownerId && actor.role !== "ADMIN") throw new HttpError(403, "只有管理员可以调整负责人。");
    const requestDigest = createHash("sha256").update(JSON.stringify([input.note, input.purpose, input.nextFollowupAt, input.ownerId])).digest("hex");
    const replay = await tx.customerFollowup.findUnique({ where: { customerId_requestId: { customerId: id, requestId: input.requestId } },
      select: { actorId: true, requestDigest: true } });
    if (replay) {
      if (replay.actorId !== actorId || replay.requestDigest !== requestDigest) throw new HttpError(409, "该提交编号已使用。");
      return { id };
    }
    if (input.ownerId && !await tx.user.findFirst({ where: { id: input.ownerId, role: { in: ["OPS", "ADMIN"] }, status: "ACTIVE",
      ...(dataScope({}) === "LIVE" ? { isDemo: false } : {}) }, select: { id: true } })) throw new HttpError(400, "请选择在用的运营负责人。");
    const fields = { purpose: input.purpose, nextFollowupAt: input.nextFollowupAt ? new Date(input.nextFollowupAt) : null };
    await tx.customerOperations.upsert({ where: { customerId: id }, create: { customerId: id, ownerId: input.ownerId ?? actorId, ...fields }, update: { ...fields, ownerId: input.ownerId } });
    await tx.customerFollowup.create({ data: { customerId: id, actorId, requestId: input.requestId, note: input.note, requestDigest } });
    await tx.auditLog.create({ data: { actorId, entity: "customers", entityId: id, action: "FOLLOWUP", change: fields.nextFollowupAt
      ? { purpose: fields.purpose, scheduled: true, ownerId: input.ownerId ?? existing?.ownerId ?? actorId }
      : { purpose: fields.purpose, scheduled: false, ownerId: input.ownerId ?? existing?.ownerId ?? actorId } } });
    return { id };
  });
}
