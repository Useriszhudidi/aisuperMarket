import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { MarketDialog } from "@/components/market/dialog";
import { Icon } from "@/components/market/icon";
import { Pagination, pageNumber } from "@/components/market/pagination";
import { ProductCard } from "@/components/market/product-card";
import { CatalogLoading, PreviewNote, Search, StatePanel, TextLink } from "@/components/market/ui";
import { filterProducts, marketUrl, readFilters, type Filters } from "@/lib/catalog/search";
import { getCatalog } from "@/lib/catalog/source";
import { scenarios, type PublicCategory } from "@/lib/catalog/types";

export const metadata: Metadata = { title: "全部商品" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function FiltersForm({ filters, label, categories }: { filters: Filters; label: string; categories: readonly PublicCategory[] }) {
  return <form action="/market" className="filters-form" aria-label={label}>
    {filters.q && <input type="hidden" name="q" value={filters.q} />}
    <fieldset>
      <legend>商品分类</legend>
      <label className="filter-option"><input type="radio" name="category" value="" defaultChecked={!filters.category} />全部分类</label>
      {categories.map(({ id, name, depth }) => <label className="filter-option" key={id} style={{ paddingInlineStart: Math.min(depth, 3) * 8 }}>
        <input type="radio" name="category" value={id} defaultChecked={filters.category === id} />{name}
      </label>)}
    </fieldset>
    <label className="field"><span>使用场景</span>
      <select name="scenario" defaultValue={filters.scenario}>
        <option value="">全部场景</option>{scenarios.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
      </select>
    </label>
    <fieldset>
      <legend>价格方式</legend>
      {([["", "全部"], ["fixed", "固定价"], ["quote", "项目报价"]] as const).map(([value, label]) =>
        <label className="filter-option" key={value}><input type="radio" name="price" value={value}
          defaultChecked={filters.price === value} />{label}</label>)}
    </fieldset>
    <label className="field"><span>排序方式</span>
      <select name="sort" defaultValue={filters.sort}>
        <option value="featured">默认排序</option><option value="price-asc">价格从低到高</option><option value="price-desc">价格从高到低</option>
      </select>
    </label>
    <div className="filter-actions">
      <button className="button button-primary" type="submit">应用筛选</button>
      <Link className="button button-secondary" href={marketUrl({ q: filters.q })}>重置筛选</Link>
    </div>
  </form>;
}

async function MarketContent({ searchParams }: Props) {
  const [query, catalog] = await Promise.all([searchParams, getCatalog()]);
  const filters = readFilters(query);
  const { categories } = catalog;
  const products = filterProducts(catalog.products, filters, categories);
  const pageSize = 12;
  const pages = Math.max(1, Math.ceil(products.length / pageSize));
  const page = Math.min(pages, pageNumber(query.page));
  const visibleProducts = products.slice((page - 1) * pageSize, page * pageSize);
  const pageHref = (target: number) => {
    const url = marketUrl(filters);
    return target === 1 ? url : `${url}${url.includes("?") ? "&" : "?"}page=${target}`;
  };
  const category = categories.find(({ id }) => id === filters.category);
  const scenario = scenarios.find(({ id }) => id === filters.scenario);
  const filterCount = Number(Boolean(category)) + Number(Boolean(scenario)) + Number(Boolean(filters.price));
  const applied = [
    { name: filters.q || undefined, href: marketUrl({ ...filters, q: "" }) },
    { name: category?.name, href: marketUrl({ ...filters, category: "" }) },
    { name: scenario?.name, href: marketUrl({ ...filters, scenario: "" }) },
    { name: filters.price === "fixed" ? "固定价" : filters.price === "quote" ? "项目报价" : "", href: marketUrl({ ...filters, price: "" }) },
    { name: filters.sort === "price-asc" ? "价格从低到高" : filters.sort === "price-desc" ? "价格从高到低" : "",
      href: marketUrl({ ...filters, sort: "featured" }) },
  ];
  const hasConditions = applied.some(({ name }) => name);

  return <div className="wrap page-space catalog-page">
    <nav className="breadcrumbs" aria-label="当前位置"><Link href="/">首页</Link><Icon name="chevron" size={13} />
      <span aria-current="page">全部商品</span></nav>
    <header className="page-heading">
      <h1>{category?.name ?? "全部商品"}</h1>
      <p>浏览 AI 工具、数字商品与服务，按场景和价格方式挑选。</p>
    </header>
    <nav className="market-categories" aria-label="快捷分类">
      <Link href={marketUrl({ ...filters, category: "" })} aria-current={!category ? "page" : undefined}>全部</Link>
      {categories.map(({ id, name }) => <Link href={marketUrl({ ...filters, category: id })} aria-current={category?.id === id ? "page" : undefined}
        key={id}>{name}</Link>)}
    </nav>
    <div className="market-layout">
      <aside className="desktop-filters" aria-label="筛选商品">
        <h2><Icon name="sliders" size={19} />筛选商品</h2>
        <FiltersForm categories={categories} filters={filters} label="桌面商品筛选" key={marketUrl(filters)} />
      </aside>
      <section className="market-results" aria-labelledby="results-heading">
        <div className="results-search">
          <Search id="catalog-search" placeholder="在当前目录中搜索" key={`search-${marketUrl(filters)}`} defaultValue={filters.q} extra={<>
            {filters.category && <input type="hidden" name="category" value={filters.category} />}
            {filters.scenario && <input type="hidden" name="scenario" value={filters.scenario} />}
            {filters.price && <input type="hidden" name="price" value={filters.price} />}
            {filters.sort !== "featured" && <input type="hidden" name="sort" value={filters.sort} />}
          </>} />
          <div className="mobile-filters" key={`filters-${marketUrl(filters)}`}>
            <MarketDialog title="筛选商品" drawer trigger={<><Icon name="sliders" size={17} />筛选{filterCount ? ` (${filterCount})` : ""}</>}>
              <FiltersForm categories={categories} filters={filters} label="移动端商品筛选" />
            </MarketDialog>
          </div>
        </div>
        <div className="results-toolbar">
          <h2 id="results-heading">{filters.q ? <>“{filters.q}”的搜索结果</> : "商品列表"} <span>共 {products.length} 件</span></h2>
          {visibleProducts.some(({ demo }) => demo) && <PreviewNote>开发演示</PreviewNote>}
        </div>
        {hasConditions && <div className="active-filters" aria-label="已应用筛选">
          {applied.map(({ name, href }, index) => name && <Link key={index} href={href} aria-label={`移除筛选：${name}`}>{name}<Icon name="close" size={14} /></Link>)}
          <TextLink href="/market">清除全部条件</TextLink>
        </div>}
        {visibleProducts.length ? <div className="product-grid market-grid">{visibleProducts.map((product) =>
          <ProductCard key={product.slug} product={product} quoteOnly={filters.price === "quote"} />)}</div>
          : <StatePanel title={catalog.products.length ? "没有符合条件的商品" : "商品暂未上架"}
              description={catalog.products.length ? "试试更短的关键词，或清除筛选后重新浏览。" : "商品目录开放后，可在这里浏览价格、规格和交付方式。"}
              action={catalog.products.length ? <TextLink href="/market">清除搜索和筛选</TextLink> : <TextLink href="/request">前往 AI 需求导购</TextLink>} />}
          <Pagination page={page} pages={pages} href={pageHref} />
      </section>
    </div>
  </div>;
}

export default function MarketPage(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><MarketContent {...props} /></Suspense>;
}
