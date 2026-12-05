import { Prisma } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import type { z } from "zod";
import { createManagedUser } from "@/lib/auth/accounts";
import { canManageCatalog, canManageUsers } from "@/lib/auth/permissions";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { publicCategoryIds } from "@/server/catalog/categories";
import { eligibleOffer, offerEligibilitySelect, skuEligibilitySelect } from "@/server/catalog/eligibility";
import { categoryForm, meta, offerForm, productForm, skuForm, supplierForm, userForm, type Resource } from "./validation";

type Tx = Prisma.TransactionClient;
type Meta = z.infer<typeof meta>;
type RecordVersion = { id: string; updatedAt: Date; status: string };

function parse<T>(form: z.ZodType<T>, input: unknown) {
  const result = form.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new HttpError(400, first?.code === "custom" ? first.message : "表单内容无效，请检查必填项与输入格式");
  }
  return result.data;
}

function revision(existing: RecordVersion | null, input: Meta) {
  if (!input.id) return;
  if (!existing) throw new HttpError(404, "记录不存在");
  if (existing.status === "ARCHIVED") throw new HttpError(409, "记录已归档");
  if (existing.updatedAt.toISOString() !== input.revision) throw new HttpError(409, "记录已变更，请刷新后重试");
}

async function categoryNodes(tx: Tx) {
  return tx.category.findMany({ select: { id: true, parentId: true, status: true, isDemo: true } });
}

async function saveCategory(tx: Tx, data: z.infer<typeof categoryForm>, target: Meta) {
  const existing = target.id ? await tx.category.findUnique({ where: { id: target.id } }) : null;
  revision(existing, target);
  if (data.parentId) {
    const nodes = await categoryNodes(tx);
    const byId = new Map(nodes.map((row) => [row.id, row]));
    let parentId: string | null = data.parentId;
    const seen = new Set(target.id ? [target.id] : []);
    while (parentId) {
      if (seen.has(parentId)) throw new HttpError(409, "分类不能成为自身的上级");
      const parent = byId.get(parentId);
      if (!parent || parent.status === "ARCHIVED") throw new HttpError(400, "上级分类不可用");
      if (data.status === "ACTIVE" && parent.status !== "ACTIVE") throw new HttpError(409, "请先上架上级分类");
      seen.add(parentId);
      parentId = parent.parentId;
    }
  }
  return existing ? tx.category.update({ where: { id: existing.id }, data }) : tx.category.create({ data });
}

async function saveProduct(tx: Tx, data: z.infer<typeof productForm>, target: Meta) {
  const existing = target.id ? await tx.product.findUnique({ where: { id: target.id, isPrivate: false } }) : null;
  revision(existing, target);
  const nodes = await categoryNodes(tx);
  if (!nodes.some(({ id, status }) => id === data.categoryId && status !== "ARCHIVED")) throw new HttpError(400, "商品分类不可用");
  if (data.status === "ACTIVE") {
    if (!publicCategoryIds(nodes, Boolean(existing?.isDemo)).has(data.categoryId)) {
      throw new HttpError(409, "商品需使用已上架的有效分类");
    }
    const skus = existing ? await tx.sku.findMany({
      where: { productId: existing.id, status: "ACTIVE" },
      select: { ...skuEligibilitySelect, offers: { select: offerEligibilitySelect } },
    }) : [];
    if (!skus.length) throw new HttpError(409, "请先为草稿商品添加至少一个上架规格");
    const now = new Date();
    if (skus.some((sku) => sku.saleEnabled && !eligibleOffer(sku, sku.offers, now, Boolean(existing?.isDemo)))) {
      throw new HttpError(409, "固定价规格需通过授权、有效供货与毛利校验，或先关闭固定价销售");
    }
  }
  return existing ? tx.product.update({ where: { id: existing.id }, data }) : tx.product.create({ data });
}

async function saveSku(tx: Tx, input: z.infer<typeof skuForm>, target: Meta) {
  const existing = target.id ? await tx.sku.findUnique({ where: { id: target.id, sourceSkuId: null } }) : null;
  revision(existing, target);
  if (existing && existing.productId !== input.productId) throw new HttpError(409, "已建规格不能转移商品");
  const product = await tx.product.findUnique({ where: { id: input.productId, isPrivate: false, status: { not: "ARCHIVED" } }, select: { isDemo: true } });
  if (!product) throw new HttpError(400, "所属商品不可用");
  const data = { ...input, saleEnabled: input.status === "ACTIVE" && input.saleEnabled };
  if (data.saleEnabled) {
    const offers = existing ? await tx.supplierOffer.findMany({ where: { skuId: existing.id }, select: offerEligibilitySelect }) : [];
    if (!eligibleOffer({ ...data, currency: "CNY" }, offers, new Date(), product.isDemo)) {
      throw new HttpError(409, "启用固定价销售需要商品规格授权、有效供货、进货成本及达标毛利");
    }
  }
  return existing ? tx.sku.update({ where: { id: existing.id }, data }) : tx.sku.create({ data });
}

async function saveSupplier(tx: Tx, data: z.infer<typeof supplierForm>, target: Meta) {
  const existing = target.id ? await tx.supplier.findUnique({ where: { id: target.id } }) : null;
  revision(existing, target);
  return existing ? tx.supplier.update({ where: { id: existing.id }, data }) : tx.supplier.create({ data });
}

async function saveOffer(tx: Tx, data: z.infer<typeof offerForm>, target: Meta, isAdmin: boolean) {
  const existing = target.id ? await tx.supplierOffer.findUnique({ where: { id: target.id } }) : null;
  revision(existing, target);
  if (existing && (existing.skuId !== data.skuId || existing.supplierId !== data.supplierId)) {
    throw new HttpError(409, "已建供货方案不能转移规格或供应商");
  }
  if (data.selfFulfilled !== undefined && data.selfFulfilled !== (existing?.selfFulfilled ?? false) && !isAdmin) {
    throw new HttpError(403, "仅管理员可设置自有履约资格");
  }
  const sku = await tx.sku.findUnique({ where: { id: data.skuId, sourceSkuId: null }, select: { status: true, deliveryKind: true } });
  if (data.selfFulfilled && sku?.deliveryKind === "PHYSICAL") throw new HttpError(400, "实物规格使用实体采购");

  const supplier = await tx.supplier.findUnique({ where: { id: data.supplierId }, select: { status: true } });
  if (!sku || !supplier || (data.status !== "ARCHIVED" && (sku.status === "ARCHIVED" || supplier.status === "ARCHIVED"))) {
    throw new HttpError(400, "关联规格或供应商不可用");
  }
  return existing ? tx.supplierOffer.update({ where: { id: existing.id }, data }) : tx.supplierOffer.create({ data });
}

async function saveUser(tx: Tx, data: z.infer<typeof userForm>, target: Meta, actorId: string, passwordHash: string | null) {
  if (!target.id) {
    if (!passwordHash) throw new HttpError(400, "新增账号需提供至少 16 位初始密码");
    return createManagedUser(tx, { name: data.name, email: data.email, role: data.role, status: data.status, passwordHash });
  }
  if (target.id === actorId) throw new HttpError(403, "管理员不能修改自己的角色或状态");
  const existing = await tx.user.findUnique({ where: { id: target.id } });
  revision(existing, target);
  if (existing?.email !== data.email) throw new HttpError(409, "账号邮箱变更需通过正式验证渠道");
  if (existing?.role === "ADMIN" && existing.status === "ACTIVE" && (data.role !== "ADMIN" || data.status !== "ACTIVE") &&
      await tx.user.count({ where: { role: "ADMIN", status: "ACTIVE" } }) < 2) throw new HttpError(409, "必须保留至少一名在用管理员");
  const user = await tx.user.update({ where: { id: target.id }, data: { name: data.name, role: data.role, status: data.status } });
  if (user.role !== existing.role || user.status !== existing.status) await tx.session.deleteMany({ where: { userId: user.id } });
  return user;
}

export async function writeAdmin(actorId: string, resource: Resource, input: unknown) {
  const permitted = resource === "users" ? canManageUsers : canManageCatalog;
  const actor = await db.user.findUnique({ where: { id: actorId, status: "ACTIVE" }, select: { role: true } });
  if (!actor || !permitted(actor.role)) throw new HttpError(403, "权限不足");

  const target = parse(meta, input);
  const account = resource === "users" ? parse(userForm, input) : undefined;
  const passwordHash = account?.password && !target.id ? await hashPassword(account.password) : null;
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async (tx) => {
        const current = await tx.user.findUnique({ where: { id: actorId, status: "ACTIVE" }, select: { role: true } });
        if (!current || !permitted(current.role)) throw new HttpError(403, "权限不足");
        const row = await (async () => {
          switch (resource) {
            case "categories": return saveCategory(tx, parse(categoryForm, input), target);
            case "products": return saveProduct(tx, parse(productForm, input), target);
            case "skus": return saveSku(tx, parse(skuForm, input), target);
            case "suppliers": return saveSupplier(tx, parse(supplierForm, input), target);
            case "offers": return saveOffer(tx, parse(offerForm, input), target, current.role === "ADMIN");
            case "users": return saveUser(tx, account!, target, actorId, passwordHash);
          }
        })();
        await tx.auditLog.create({ data: {
          actorId, action: target.id ? (row.status === "ARCHIVED" ? "ARCHIVE" : "UPDATE") : "CREATE",
          entity: resource, entityId: row.id,
          change: { status: row.status,
            ...("role" in row ? { role: row.role } : {}),
            ...("authorization" in row ? { authorization: row.authorization } : {}),
            ...("selfFulfilled" in row ? { selfFulfilled: row.selfFulfilled } : {}),
            ...("saleEnabled" in row ? { priceMode: row.priceMode, saleEnabled: row.saleEnabled } : {}),
          },
        } });
        return { id: row.id };
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2034" && attempt < 2) continue;
        if (error.code === "P2034") throw new HttpError(409, "记录正在变更，请稍后重试");
        if (error.code === "P2002") throw new HttpError(409, "编码、标识或邮箱已存在");
        if (error.code === "P2003") throw new HttpError(409, "关联记录已变更，请刷新后重试");
      }
      throw error;
    }
  }
}
