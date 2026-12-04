export const categories = [
  { id: "software", name: "AI 软件", icon: "grid" },
  { id: "models", name: "模型与 API", icon: "layers" },
  { id: "agents", name: "智能体与工作流", icon: "workflow" },
  { id: "assets", name: "数字商品", icon: "file" },
  { id: "media", name: "创意制作", icon: "film" },
  { id: "services", name: "定制服务", icon: "briefcase" },
  { id: "learning", name: "教育培训", icon: "book" },
  { id: "compute", name: "算力与部署", icon: "chip" },
  { id: "hardware", name: "AI 硬件", icon: "box" },
] as const;

export const scenarios = [
  { id: "writing", name: "文案写作", icon: "pen", keywords: ["写作", "文案", "文章", "纪要"] },
  { id: "design", name: "设计制图", icon: "image", keywords: ["设计", "制图", "海报", "图片"] },
  { id: "video", name: "视频制作", icon: "film", keywords: ["视频", "剪辑", "字幕", "短片"] },
  { id: "office", name: "办公提效", icon: "file", keywords: ["办公", "报告", "表格", "会议", "合同"] },
  { id: "development", name: "编程开发", icon: "code", keywords: ["代码", "编程", "开发", "模型", "GPU", "推理"] },
  { id: "marketing", name: "营销运营", icon: "megaphone", keywords: ["营销", "电商", "运营", "内容"] },
  { id: "automation", name: "企业自动化", icon: "workflow", keywords: ["自动化", "客服", "工单", "企业", "流程", "知识库"] },
] as const;

export type CategoryId = (typeof categories)[number]["id"];
export type ScenarioId = (typeof scenarios)[number]["id"];
export type Artwork = "documents" | "video" | "nodes" | "compute";
export type Price = { mode: "fixed"; cents: number; billing: string } | { mode: "quote" };
export type Sku = {
  id: string;
  name: string;
  description: string;
  price: Price;
  delivery: string;
  timing: string;
  limits: string;
  support: string;
};

export type Product = {
  slug: string;
  name: string;
  category: CategoryId;
  summary: string;
  description: string;
  audience: string;
  scenarios: readonly ScenarioId[];
  artwork: Artwork;
  deliveryType: string;
  skus: readonly [Sku, ...Sku[]];
};

export type Catalog = {
  preview: boolean;
  products: readonly Product[];
};
