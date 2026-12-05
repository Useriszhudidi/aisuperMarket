import { randomUUID } from "node:crypto";
import type { Role } from "@prisma/client";
import { db } from "@/lib/db";

export const quoteUser = (role: Role) => db.user.create({ data: {
  name: `需求验收 ${role}`, role, email: `quote-${randomUUID()}@example.test`,
} });

export async function quoteSupply(isDemo = true) {
  const key = randomUUID().slice(0, 13);
  const category = await db.category.create({ data: { name: "定制验收分类", slug: `quote-${key}`, status: "ACTIVE", isDemo } });
  const product = await db.product.create({ data: {
    categoryId: category.id, name: "演示知识库实施方案", slug: `quote-${key}-product`, status: "ACTIVE", isDemo,
    summary: "知识库需求验收", description: "报价源方案，仅用于隔离环境验收", audience: "团队",
  } });
  const sku = await db.sku.create({ data: {
    productId: product.id, name: "演示咨询规格", code: "quote", status: "ACTIVE", priceMode: "QUOTE",
    authorization: "VERIFIED", authorizationRef: "DEMO-QUOTE-SKU-AUTH", billingKind: "PROJECT", billingLabel: "项目",
    description: "知识库演示实施与培训", audience: "团队", deliveryKind: "CUSTOM_PROJECT",
    delivery: "交付知识库", timing: "五个工作日", limits: "限演示", refundPolicyVersion: "V1", support: "测试退款约定",
  } });
  const supplier = await db.supplier.create({ data: {
    name: "隔离供应商资料", code: `quote-supplier-${key}`, status: "ACTIVE", isDemo,
  } });
  const offer = await db.supplierOffer.create({ data: {
    skuId: sku.id, supplierId: supplier.id, label: `演示实施选项 ${key}`, costCents: 12_000, status: "CONFIRMED",
    authorization: "VERIFIED", authorizationRef: "DEMO-QUOTE-OFFER-AUTH", leadTime: "五个工作日",
    validFrom: new Date(Date.now() - 86_400_000), validUntil: new Date(Date.now() + 86_400_000),
  } });
  return { offer, sku, product };
}

export const quoteDraft = (override: { amountCents?: number; expiresAt?: string } = {}) => ({
  requestId: randomUUID(), title: "仅客户可见知识库交付方案", scope: "配置单个知识库与脱敏演示资料集",
  amountCents: 20_000, timing: "五个工作日", acceptanceCriteria: "试用账号通过五条知识库检索用例",
  limits: "仅用于团队内部试用", refundTerms: "依合同约定与法定权利处理", refundPolicyVersion: "QA-V1",
  expiresAt: new Date(Date.now() + 1_200_000).toISOString(), ...override,
});
