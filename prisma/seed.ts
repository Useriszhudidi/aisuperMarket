import "dotenv/config";
import type { BillingKind, DeliveryKind } from "@prisma/client";
import { db } from "../src/lib/db";
import type { Product } from "../src/lib/catalog/types";
import { demoProducts } from "./demo-catalog";
import { localDatabase } from "./development-target";

const names: Record<string, string> = {
  software: "AI 软件", models: "模型与 API", agents: "智能体与工作流", assets: "数字商品",
  media: "创意制作", services: "定制服务", learning: "教育培训", compute: "算力与部署", hardware: "AI 硬件",
};
const kinds: Record<string, DeliveryKind> = {
  授权激活: "LICENSE", 数字资料: "DIGITAL", 额度开通: "API_CREDITS", 人工服务: "MANUAL_SERVICE", 实物交付: "PHYSICAL", 定制项目: "CUSTOM_PROJECT",
};

try {
  const mode = process.env.NODE_ENV;
  if (process.env.DEMO_SEED !== "1" || (mode !== "development" && mode !== "test")) {
    throw new Error("演示 seed 仅在开发或测试环境显式启用");
  }
  localDatabase(process.env.DATABASE_URL, /^(?:ai_market_dev|ai_market_stage(?:03|04a|04b|05a|05b|06a|06b|07a|07b|08a|08b)_(?:test|e2e)(?:_[a-z0-9]+)?|ai_market)$/);
  await db.$transaction(async (tx) => {
    const supplier = await tx.supplier.upsert({
      where: { code: "demo-stage03-supplier" }, update: {},
      create: { code: "demo-stage03-supplier", name: "演示供应来源", status: "ACTIVE", isDemo: true },
    });
    if (!supplier.isDemo) throw new Error("演示编码已被占用");
    const now = new Date();
    const expires = new Date(now.getTime() + 90 * 86_400_000);
    for (const [index, product] of (demoProducts as readonly Product[]).entries()) {
      const categorySlug = `demo-${product.category}`;
      const category = await tx.category.upsert({
        where: { slug: categorySlug }, update: {}, create: {
          slug: categorySlug, name: names[product.category], artwork: product.artwork, status: "ACTIVE", isDemo: true, sortOrder: index,
        },
      });
      const slug = `demo-${product.slug}`;
      if (!category.isDemo) throw new Error("演示分类编码已被占用");
      const existing = await tx.product.findUnique({ where: { slug }, select: { isDemo: true } });
      if (existing) {
        if (!existing.isDemo) throw new Error("演示商品编码已被占用");
        continue;
      }

      const row = await tx.product.create({ data: {
        slug, name: product.name, summary: product.summary, description: product.description, audience: product.audience,
        scenes: [...product.scenarios], categoryId: category.id, status: "ACTIVE", isDemo: true, detailMedia: [],
      } });
      for (const sku of product.skus) {
        const price = sku.price.mode === "fixed" ? sku.price : null;
        const billingKind: BillingKind = price?.billing === "月" ? "FIXED_PERIOD" :
          price?.billing === "包" ? "CREDIT_PACK" : price ? "ONE_TIME" : "PROJECT";
        const stored = await tx.sku.create({ data: {
          productId: row.id, code: sku.id, name: sku.name, description: sku.description, audience: product.audience,
          scenes: [...product.scenarios], status: "ACTIVE", billingKind, billingLabel: price?.billing ?? "按项目",
          priceMode: price ? "FIXED" : "QUOTE", priceCents: price?.cents, saleEnabled: Boolean(price),
          deliveryKind: kinds[product.deliveryType], delivery: sku.delivery, timing: sku.timing, limits: sku.limits, support: sku.support,
          refundPolicyVersion: "DEMO-1", minMarginBps: price ? 1000 : null,
          authorization: price ? "VERIFIED" : "PENDING", authorizationRef: price ? "DEMO-ONLY-SKU" : null,
        } });
        if (price) await tx.supplierOffer.create({ data: {
          skuId: stored.id, supplierId: supplier.id, label: "演示供货", costCents: Math.floor(price.cents / 2),
          authorization: "VERIFIED", authorizationRef: "DEMO-ONLY-OFFER",
          status: "CONFIRMED", validFrom: now, validUntil: expires, leadTime: "仅演示",
        } });
      }
    }
  }, { timeout: 20_000 });
  console.info("演示目录已写入隔离数据库。");
} catch {
  console.error("演示 seed 已拒绝或失败，请确认本地隔离库、环境与 DEMO_SEED 开关。");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
