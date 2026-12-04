import { describe, expect, it } from "vitest";
import { filterProducts, marketUrl, matchProducts, readFilters } from "../../src/lib/catalog/search";
import type { Product, Sku } from "../../src/lib/catalog/types";

const sku: Omit<Sku, "price"> = {
  id: "base", name: "标准版", description: "一份许可", delivery: "数字资料", timing: "待定", limits: "单人使用", support: "按条款",
};
const writing: Product = {
  slug: "writing", name: "会议工具 Pro", category: "software", summary: "文档纪要",
  description: "文档工具", audience: "个人", scenarios: ["writing", "office"], artwork: "documents", deliveryType: "数字资料",
  skus: [{ ...sku, price: { mode: "fixed", cents: 3900, billing: "月" } }],
};
const workflow: Product = {
  ...writing, slug: "workflow", name: "客服自动化", category: "agents", scenarios: ["automation"],
  skus: [{ ...sku, price: { mode: "quote" } }],
};
const mixed: Product = {
  ...workflow, slug: "mixed", name: "团队工作流",
  skus: [...workflow.skus, { ...sku, id: "fixed", price: { mode: "fixed", cents: 12900, billing: "套" } }],
};
const products = [workflow, mixed, writing];

describe("stage 02 catalog", () => {
  it("normalizes query values and preserves Chinese search terms in links", () => {
    const filters = readFilters({ q: ["  会议 pro  ", "ignored"], sort: "unknown", scenario: "invalid" });
    expect(filterProducts(products, filters)).toEqual([writing]);
    expect(new URL(marketUrl(filters), "http://example.test").searchParams.get("q")).toBe("会议 pro");
  });

  it("sorts numeric prices and keeps quote-only products after fixed prices", () => {
    expect(filterProducts(products, readFilters({ sort: "price-asc" }))).toEqual([writing, mixed, workflow]);
    expect(filterProducts(products, readFilters({ sort: "price-desc" }))).toEqual([mixed, writing, workflow]);
  });

  it("combines category, scenario and SKU price mode without losing mixed offers", () => {
    const filters = readFilters({ category: "agents", scenario: "automation", price: "quote" });
    expect(filterProducts(products, filters)).toEqual([workflow, mixed]);
  });

  it("requires a matching intent and a known fixed price when a budget is supplied", () => {
    expect(matchProducts(products, "我想整理会议纪要", "", 3900)).toEqual([writing]);
    expect(matchProducts(products, "需要客服自动化", "automation", 12000)).toEqual([]);
    expect(matchProducts(products, "需要客服自动化", "automation", 12900)).toEqual([mixed]);
    expect(matchProducts(products, "火星", "", null)).toEqual([]);
  });
});
