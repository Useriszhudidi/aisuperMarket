import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { Icon } from "@/components/market/icon";
import { HeroIntent } from "@/components/market/intent";
import { ProductCard } from "@/components/market/product-card";
import { CatalogLoading, PreviewNote, StatePanel, TextLink } from "@/components/market/ui";
import { marketUrl } from "@/lib/catalog/search";
import { getCatalog } from "@/lib/catalog/source";
import { scenarios } from "@/lib/catalog/types";

async function HomeContent() {
  const catalog = await getCatalog({ take: 4 });

  return <>
    <nav className="category-strip" aria-label="商品分类">
      <div className="wrap category-inner">
        <Link href="/market" className="all-categories"><Icon name="grid" size={17} />全部分类</Link>
        {catalog.categories.filter(({ parentId }) => !parentId).map(({ id, name }) => <Link href={marketUrl({ category: id })} key={id}>{name}</Link>)}
      </div>
    </nav>

    <div className="wrap home-wrap">
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-text">
          <p className="eyebrow"><Icon name="sparkle" size={17} />AI 商品与服务商城</p>
          <h1 id="hero-title">你想用 AI 做什么？</h1>
          <p className="hero-lead">从软件工具到企业定制。按需求找商品，对比价格和交付方式。</p>
          <HeroIntent />
          <TextLink href="/market">直接浏览全部商品</TextLink>
        </div>
        <div className="hero-art">
          <Image src="/market/hero.webp" alt="" fill sizes="(max-width: 680px) 100vw, 50vw" preload unoptimized />
        </div>
      </section>

      <section className="home-section" aria-labelledby="scenario-title">
        <div className="section-heading"><h2 id="scenario-title">按场景选购</h2></div>
        <ul className="scenario-grid">
          {scenarios.map(({ id, name, icon }) => <li key={id}>
            <Link className="scenario-link" href={marketUrl({ scenario: id })}>
              <span className="scenario-icon"><Icon name={icon} size={21} /></span><span>{name}</span>
              <Icon name="chevron" size={14} />
            </Link>
          </li>)}
        </ul>
      </section>

      <section className="home-section" aria-labelledby="shelf-title">
        <div className="section-heading">
          <div><h2 id="shelf-title">商品货架</h2>
            {catalog.preview && <PreviewNote />}</div>
          <TextLink href="/market">查看全部<span className="sr-only">商品</span></TextLink>
        </div>
        {catalog.products.length ? <div className="product-grid">
          {catalog.products.map((product) => <ProductCard key={product.slug} product={product} />)}
        </div> : <StatePanel title="商品暂未上架" description="商品目录开放后，可在这里按场景和交付方式选购。" icon="box"
          action={<TextLink href="/enterprise">查看企业定制入口</TextLink>} />}
      </section>

      <section className="enterprise-band" aria-labelledby="home-enterprise-title">
        <div className="enterprise-band-icon"><Icon name="briefcase" size={27} /></div>
        <div><h2 id="home-enterprise-title">为团队选型，或定制一套方案</h2>
          <p>适用于知识库搭建、内部流程自动化和团队工具部署。</p></div>
        <Link href="/enterprise" className="button button-primary">了解企业定制<Icon name="arrow" size={17} /></Link>
      </section>

      <section className="service-strip" aria-label="交易说明">
        <div><Icon name="file" /><div><h2>价格与规格</h2><p>固定价与项目报价分别展示。</p></div></div>
        <div><Icon name="box" /><div><h2>交付方式</h2><p>在商品详情查看交付内容和周期。</p></div></div>
        <div><Icon name="shield" /><div><h2>售后条款</h2><p>正式交易以商品条款和订单约定为准。</p></div></div>
      </section>
    </div>
  </>;
}

export default function Home() {
  return <Suspense fallback={<CatalogLoading />}><HomeContent /></Suspense>;
}
