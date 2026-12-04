import { scenarios, type CategoryId, type Product, type PublicCategory, type ScenarioId } from "./types";

type Query = Record<string, string | string[] | undefined>;
const SORT_OPTIONS = ["featured", "price-asc", "price-desc"] as const;
const PRICE_OPTIONS = ["fixed", "quote"] as const;
const first = (value: string | string[] | undefined) => typeof value === "string" ? value : value?.[0] ?? "";

export type Filters = {
  q: string;
  category: CategoryId | "";
  scenario: ScenarioId | "";
  price: (typeof PRICE_OPTIONS)[number] | "";
  sort: (typeof SORT_OPTIONS)[number];
};

export function readFilters(query: Query): Filters {
  const category = first(query.category);
  const scenario = scenarios.find(({ id }) => id === first(query.scenario))?.id ?? "";
  return {
    q: first(query.q).trim().slice(0, 100),
    category: /^[a-z0-9-]{1,80}$/.test(category) ? category : "",
    scenario,
    price: PRICE_OPTIONS.find((mode) => mode === first(query.price)) ?? "",
    sort: SORT_OPTIONS.find((mode) => mode === first(query.sort)) ?? "featured",
  };
}


export function marketUrl(filters: Partial<Filters> = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && !(key === "sort" && value === "featured")) params.set(key, value);
  }
  return params.size ? `/market?${params}` : "/market";
}

export function entryPrice(product: Product) {
  const prices = product.skus.flatMap(({ price }) => price.mode === "fixed" ? [price] : []);
  return prices.reduce<(typeof prices)[number] | undefined>(
    (lowest, price) => !lowest || price.cents < lowest.cents ? price : lowest, undefined,
  );
}

function searchable(product: Product) {
  return [
    product.name, product.summary, product.description, product.deliveryType,
    product.categoryName,
    ...scenarios.filter(({ id }) => product.scenarios.includes(id)).map(({ name }) => name),
    ...product.skus.map(({ name }) => name),
  ].join(" ").toLocaleLowerCase("zh-CN");
}

function matchesTerms(product: Product, terms: readonly string[]) {
  if (!terms.length) return true;
  const text = searchable(product);
  return terms.every((term) => text.includes(term));
}

export function descendantCategories(category: string, categories: readonly PublicCategory[]) {
  const ids = new Set([category]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of categories) {
      if (item.parentId && ids.has(item.parentId) && !ids.has(item.id)) {
        ids.add(item.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function filterProducts(products: readonly Product[], filters: Filters, categories: readonly PublicCategory[] = []) {
  const subcategories = descendantCategories(filters.category, categories);
  const terms = filters.q.toLocaleLowerCase("zh-CN").split(/\s+/).filter(Boolean);
  const filtered = products.filter((product) =>
    (!filters.category || subcategories.has(product.category)) &&
    (!filters.scenario || product.scenarios.includes(filters.scenario)) &&
    (!filters.price || product.skus.some(({ price }) => price.mode === filters.price)) &&
    matchesTerms(product, terms),
  );
  if (filters.sort === "featured" || filters.price === "quote") return filtered;

  return filtered.sort((a, b) => {
    const aPrice = entryPrice(a)?.cents;
    const bPrice = entryPrice(b)?.cents;
    if (aPrice === undefined) return bPrice === undefined ? 0 : 1;
    if (bPrice === undefined) return -1;
    return filters.sort === "price-asc" ? aPrice - bPrice : bPrice - aPrice;
  });
}

export function matchProducts(products: readonly Product[], intent: string, scenario: ScenarioId | "", budget: number | null) {
  const normalized = intent.toLocaleLowerCase("zh-CN");
  const detected = scenarios.filter(({ keywords }) => keywords.some((keyword) => normalized.includes(keyword)));
  return products
    .map((product) => ({
      product,
      score: Number(normalized.includes(product.name.toLocaleLowerCase("zh-CN"))) * 3 +
        detected.filter(({ id }) => product.scenarios.includes(id)).length + Number(Boolean(scenario)),
    }))
    .filter(({ product, score }) => score > 0 &&
      (!scenario || product.scenarios.includes(scenario)) &&
      (budget === null || product.skus.some(({ price }) => price.mode === "fixed" && price.cents <= budget)))
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(({ product }) => product);
}
