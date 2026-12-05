import type { BillingKind, DeliveryKind } from "@prisma/client";

export const scenarios = [
  { id: "writing", name: "文案写作", icon: "pen", keywords: ["写作", "文案", "文章", "纪要"] },
  { id: "design", name: "设计制图", icon: "image", keywords: ["设计", "制图", "海报", "图片"] },
  { id: "video", name: "视频制作", icon: "film", keywords: ["视频", "剪辑", "字幕", "短片"] },
  { id: "office", name: "办公提效", icon: "file", keywords: ["办公", "报告", "表格", "会议", "合同"] },
  { id: "development", name: "编程开发", icon: "code", keywords: ["代码", "编程", "开发", "模型", "GPU", "推理"] },
  { id: "marketing", name: "营销运营", icon: "megaphone", keywords: ["营销", "电商", "运营", "内容"] },
  { id: "automation", name: "企业自动化", icon: "workflow", keywords: ["自动化", "客服", "工单", "企业", "流程", "知识库"] },
] as const;

export type CategoryId = string;
export type ScenarioId = (typeof scenarios)[number]["id"];
export type Artwork = "documents" | "video" | "nodes" | "compute";
export type Price = { mode: "fixed"; cents: number; billing: string } | { mode: "quote" };
export type Sku = {
  configuredPriceMode?: "FIXED" | "QUOTE";
  billingKind?: BillingKind;
  deliveryKind?: DeliveryKind;
  deliveryLabel?: string;
  scenarios?: readonly ScenarioId[];
  id: string;
  name: string;
  description: string;
  price: Price;
  delivery: string;
  timing: string;
  limits: string;
  support: string;
  refundPolicyVersion?: string;
  audience?: string;
};

export type Product = {
  slug: string;
  name: string;
  category: CategoryId;
  categoryName?: string;
  coverUrl?: string;
  detailMedia?: readonly string[];
  demo?: boolean;
  summary: string;
  description: string;
  audience: string;
  scenarios: readonly ScenarioId[];
  artwork: Artwork;
  deliveryType: string;
  skus: readonly [Sku, ...Sku[]];
};

export type PublicCategory = { id: CategoryId; parentId: CategoryId | null; name: string; depth: number };

export type Catalog = {
  categories: readonly PublicCategory[];
  preview: boolean;
  products: readonly Product[];
};
