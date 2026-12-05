import { Prisma, type PrismaClient, type DeliveryKind } from "@prisma/client";
import type { Artwork, Catalog, Price, Product, PublicCategory, Sku } from "@/lib/catalog/types";
import { scenarios } from "@/lib/catalog/types";
import { publicCategoryIds } from "./categories";
import { eligibleOffer, offerEligibilitySelect, skuEligibilitySelect } from "./eligibility";

export const deliveryLabels: Record<DeliveryKind, string> = {
  LICENSE: "授权激活", DIGITAL: "数字资料", API_CREDITS: "额度开通",
  MANUAL_SERVICE: "人工服务", PHYSICAL: "实物交付", CUSTOM_PROJECT: "定制项目",
};

const catalogSkus = {
  ...skuEligibilitySelect,
  id: true, name: true, description: true, audience: true, scenes: true, billingKind: true, billingLabel: true, deliveryKind: true,
  delivery: true, timing: true, limits: true, support: true,
  offers: { where: { status: "CONFIRMED" }, select: offerEligibilitySelect },
} satisfies Prisma.SkuSelect;

const productSelect = {
  slug: true, name: true, summary: true, description: true, audience: true, scenes: true,
  coverUrl: true, detailMedia: true, isDemo: true,
  category: { select: { slug: true, name: true, artwork: true } },
  skus: { where: { status: "ACTIVE" }, select: catalogSkus, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
} satisfies Prisma.ProductSelect;

type SelectedProduct = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

function artwork(value: string): Artwork {
  return value === "video" || value === "nodes" || value === "compute" ? value : "documents";
}

function productDto(row: SelectedProduct, now: Date, includeDemo: boolean): Product | null {
  const skus = row.skus.map((sku): Sku => {
    const fixed = eligibleOffer(sku, sku.offers, now, includeDemo);
    const price: Price = fixed && sku.priceCents !== null ? { mode: "fixed", cents: sku.priceCents, billing: sku.billingLabel } : { mode: "quote" };
    return {
      id: sku.id, name: sku.name, description: sku.description, audience: sku.audience,
      price, configuredPriceMode: sku.priceMode, billingKind: sku.billingKind, deliveryKind: sku.deliveryKind,
      deliveryLabel: deliveryLabels[sku.deliveryKind], scenarios: scenarios.flatMap(({ id }) => sku.scenes.includes(id) ? [id] : []),
      delivery: sku.delivery, timing: sku.timing, limits: sku.limits,
      support: sku.support, refundPolicyVersion: sku.refundPolicyVersion,
    };
  });
  const [first, ...rest] = skus;
  if (!first) return null;
  return {
    slug: row.slug, name: row.name, summary: row.summary, description: row.description, audience: row.audience,
    category: row.category.slug, categoryName: row.category.name, artwork: artwork(row.category.artwork),
    scenarios: scenarios.flatMap(({ id }) => row.scenes.includes(id) ? [id] : []),
    deliveryType: deliveryLabels[row.skus[0].deliveryKind],
    coverUrl: row.coverUrl ?? undefined, detailMedia: row.detailMedia, demo: row.isDemo, skus: [first, ...rest],
  };
}

type CatalogQuery = { slug?: string; take?: number };

export async function readPublicCatalog(db: PrismaClient, includeDemo: boolean, query: CatalogQuery = {}, now = new Date()): Promise<Catalog> {
  return db.$transaction(async (tx) => {
    const nodes = await tx.category.findMany({
      select: { id: true, slug: true, parentId: true, name: true, status: true, isDemo: true, sortOrder: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    const available = publicCategoryIds(nodes, includeDemo);
    const visible = nodes.filter((node) => available.has(node.id));
    const children = Map.groupBy(visible, ({ parentId }) => parentId);
    const buildTree = (parentId: string | null, parentSlug: string | null, depth: number): PublicCategory[] =>
      (children.get(parentId) ?? []).flatMap((node) => [
        { id: node.slug, parentId: parentSlug, name: node.name, depth },
        ...buildTree(node.id, node.slug, depth + 1),
      ]);

    const rows = await tx.product.findMany({
      where: {
        slug: query.slug, status: "ACTIVE", isPrivate: false, isDemo: includeDemo ? undefined : false,
        categoryId: { in: [...available] }, skus: { some: { status: "ACTIVE" } },
      },
      select: productSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: query.take,
    });
    const products = rows.flatMap((row) => {
      const item = productDto(row, now, includeDemo && row.isDemo);
      return item ? [item] : [];
    });
    return { categories: buildTree(null, null, 0), products, preview: products.some(({ demo }) => demo) };
  }, { isolationLevel: "RepeatableRead" });
}
