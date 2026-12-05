import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { roleLabels } from "@/lib/auth/permissions";
import { pageNumber } from "@/components/market/pagination";
import { accountStatuses, offerStatuses, recordStatuses, type Resource } from "./validation";

export const titles: Record<Resource, string> = {
  categories: "分类管理", products: "商品管理", skus: "规格管理",
  suppliers: "供应商管理", offers: "供货方案", users: "账号管理",
};
export const statusLabels: Record<string, string> = {
  DRAFT: "草稿", ACTIVE: "已启用", PAUSED: "已暂停", ARCHIVED: "已归档",
  CONFIRMED: "已确认", DISABLED: "已停用", PENDING: "待核验", VERIFIED: "已核验", REJECTED: "未通过",
};

export function statusOptions(resource: Resource): readonly string[] {
  return resource === "users" ? accountStatuses : resource === "offers" ? offerStatuses : recordStatuses;
}

type ListQuery = Record<string, string | string[] | undefined>;
type Row = { id: string; name: string; code: string; context: string; status: string; updatedAt: Date };
type Option = { value: string; label: string };
const pageSize = 12;
const contains = (q: string): Prisma.StringFilter => ({ contains: q, mode: "insensitive" });
const first = (entry: string | string[] | undefined) => typeof entry === "string" ? entry : "";

export async function listAdmin(resource: Resource, query: ListQuery) {
  const q = first(query.q).trim().slice(0, 100);
  const requested = pageNumber(query.page);
  const filter = contains(q);
  const selection = first(query.status);
  const status = recordStatuses.find((item) => item === selection);
  const common = { orderBy: [{ updatedAt: "desc" as const }, { id: "asc" as const }], take: pageSize };
  async function page<T>(count: Promise<number>, find: (skip: number) => Promise<T[]>, map: (item: T) => Row) {
    const total = await count;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const current = Math.min(requested, pages);
    return { total, page: current, pages, q, status: statusOptions(resource).includes(selection) ? selection : "", rows: (await find((current - 1) * pageSize)).map(map) };
  }

  switch (resource) {
    case "categories": {
      const where = { status, OR: q ? [{ name: filter }, { slug: filter }] : undefined };
      return page(db.category.count({ where }), (skip) => db.category.findMany({
        where, skip, ...common, include: { parent: { select: { name: true } } },
      }), (row) => ({ ...row, code: row.slug, context: row.parent?.name ?? "一级分类" }));
    }
    case "products": {
      const where = { status, isPrivate: false, OR: q ? [{ name: filter }, { slug: filter }, { category: { name: filter } }] : undefined };
      return page(db.product.count({ where }), (skip) => db.product.findMany({
        where, skip, ...common,
        select: { id: true, name: true, slug: true, status: true, updatedAt: true, isDemo: true,
          category: { select: { name: true } }, _count: { select: { skus: true } } },
      }), (row) => ({ ...row, code: row.slug, context: `${row.category.name} · ${row._count.skus} 个规格${row.isDemo ? " · 演示" : ""}` }));
    }
    case "skus": {
      const productId = first(query.productId);
      const where: Prisma.SkuWhereInput = { productId: productId || undefined, status, product: { isPrivate: false }, OR: q ?
        [{ name: filter }, { code: filter }, { product: { name: filter } }] : undefined };
      return page(db.sku.count({ where }), (skip) => db.sku.findMany({
        where, skip, ...common, select: { id: true, name: true, code: true, status: true, updatedAt: true,
          priceMode: true, saleEnabled: true, product: { select: { name: true } } },
      }), (row) => ({ ...row, context: `${row.product.name} · ${row.priceMode === "QUOTE" ? "询价" : row.saleEnabled ? "固定价已申请启用" : "固定价未启用"}` }));
    }
    case "suppliers": {
      const where = { status, OR: q ? [{ name: filter }, { code: filter }] : undefined };
      return page(db.supplier.count({ where }), (skip) => db.supplier.findMany({
        where, skip, ...common, select: { id: true, name: true, code: true, status: true, updatedAt: true,
          isDemo: true, _count: { select: { offers: true } } },
      }), (row) => ({ ...row, context: `${row._count.offers} 个供货方案${row.isDemo ? " · 演示" : ""}` }));
    }
    case "offers": {
      const skuId = first(query.skuId);
      const where: Prisma.SupplierOfferWhereInput = { skuId: skuId || undefined, sku: { product: { isPrivate: false } }, status: offerStatuses.find((item) => item === selection), OR: q ?
        [{ label: filter }, { supplier: { name: filter } }, { sku: { name: filter } }] : undefined };
      const now = new Date();
      return page(db.supplierOffer.count({ where }), (skip) => db.supplierOffer.findMany({
        where, skip, ...common, select: { id: true, label: true, status: true, updatedAt: true, authorization: true, validUntil: true,
          supplier: { select: { name: true } }, sku: { select: { name: true } } },
      }), (row) => ({ ...row, name: row.label, code: row.supplier.name,
        context: `${row.sku.name} · ${statusLabels[row.authorization]}${row.validUntil && row.validUntil <= now ? " · 已过期" : ""}` }));
    }
    case "users": {
      const where = { isDemo: process.env.NODE_ENV === "production" ? false : undefined, status: accountStatuses.find((item) => item === selection), OR: q ? [{ name: filter }, { email: filter }] : undefined };
      return page(db.user.count({ where }), (skip) => db.user.findMany({
        where, skip, ...common, select: { id: true, name: true, email: true, emailVerified: true, status: true, updatedAt: true, role: true },
      }), (row) => ({ ...row, code: row.email, context: `${roleLabels[row.role]} · ${row.emailVerified ? "已验证" : "待验证"}` }));
    }
  }
}

export async function editAdmin(resource: Resource, id: string | undefined) {
  switch (resource) {
    case "categories": return id ? db.category.findUnique({ where: { id } }) : null;
    case "products": return id ? db.product.findUnique({ where: { id, isPrivate: false } }) : null;
    case "skus": return id ? db.sku.findUnique({ where: { id, sourceSkuId: null } }) : null;
    case "suppliers": return id ? db.supplier.findUnique({ where: { id } }) : null;
    case "offers": return id ? db.supplierOffer.findUnique({ where: { id } }) : null;
    case "users": return id ? db.user.findUnique({
      where: { id, isDemo: process.env.NODE_ENV === "production" ? false : undefined }, select: { id: true, name: true, email: true, role: true, status: true, updatedAt: true },
    }) : null;
  }
}

export async function editorOptions(resource: Resource, id?: string): Promise<Record<string, Option[]>> {
  switch (resource) {
    case "categories":
    case "products": {
      const rows = await db.category.findMany({ where: { status: { not: "ARCHIVED" }, id: { not: id } },
        select: { id: true, name: true, slug: true }, orderBy: { name: "asc" } });
      return { [resource === "categories" ? "parentId" : "categoryId"]: rows.map((row) => ({ value: row.id, label: `${row.name} · ${row.slug}` })) };
    }
    case "skus": {
      const rows = await db.product.findMany({ where: { status: { not: "ARCHIVED" }, isPrivate: false },
        select: { id: true, name: true, slug: true }, orderBy: { name: "asc" } });
      return { productId: rows.map((row) => ({ value: row.id, label: `${row.name} · ${row.slug}` })) };
    }
    case "offers": {
      const [skus, suppliers] = await Promise.all([
        db.sku.findMany({ where: { status: { not: "ARCHIVED" }, sourceSkuId: null }, select: { id: true, name: true, product: { select: { name: true } } }, orderBy: { name: "asc" } }),
        db.supplier.findMany({ where: { status: { not: "ARCHIVED" } }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" } }),
      ]);
      return {
        skuId: skus.map((row) => ({ value: row.id, label: `${row.product.name} · ${row.name}` })),
        supplierId: suppliers.map((row) => ({ value: row.id, label: `${row.name} · ${row.code}` })),
      };
    }
    default: return {};
  }
}
