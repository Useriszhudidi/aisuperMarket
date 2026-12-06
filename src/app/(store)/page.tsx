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
          <h1 id="hero-title">你想用 AI 做什么？</h1>
          <p className="hero-lead">选购 AI 软件、模型和服务，比较规格、价格与交付方式。</p>
          <HeroIntent />
          <Link href="/market" className="button button-secondary hero-browse">浏览全部商品<Icon name="arrow" size={17} /></Link>
        </div>
        <div className="hero-art">
          <Image src="/market/hero.webp" alt="" fill sizes="(max-width: 680px) 100vw, 42vw" preload unoptimized />
        </div>
      </section>

      <section className="home-section scenario-section" aria-labelledby="scenario-title">
        <div className="section-heading"><h2 id="scenario-title">按场景选购</h2></div>
        <ul className="scenario-grid">
          {scenarios.map(({ id, name, icon }) => <li key={id}>
            <Link className="scenario-link" href={marketUrl({ scenario: id })}>
              <span className="scenario-icon"><Icon name={icon} size={18} /></span><span>{name}</span>
            </Link>
          </li>)}
        </ul>
      </section>

      <section className="home-section shelf-section" aria-labelledby="shelf-title">
        <div className="section-heading">
          <div><h2 id="shelf-title">商品货架</h2>
            {catalog.preview && <PreviewNote>开发演示商品</PreviewNote>}</div>
          <TextLink href="/market">查看全部<span className="sr-only">商品</span></TextLink>
        </div>
        {catalog.products.length ? <div className="product-grid">
          {catalog.products.map((product) => <ProductCard key={product.slug} product={product} />)}
        </div> : <StatePanel title="商品暂未上架" description="商品目录开放后，可在这里按场景和交付方式选购。" icon="box"
          action={<div className="button-row"><TextLink href="/request">描述购买需求</TextLink><TextLink href="/enterprise">提交定制需求</TextLink></div>} />}
      </section>

      <section className="enterprise-band" aria-labelledby="home-enterprise-title">
        <div className="enterprise-band-icon"><Icon name="briefcase" size={27} /></div>
        <div><h2 id="home-enterprise-title">为团队选型，或定制一套方案</h2>
          <p>适用于知识库搭建、内部流程自动化和团队工具部署。</p></div>
        <Link href="/enterprise" className="button button-primary">提交定制需求<Icon name="arrow" size={17} /></Link>
      </section>

    </div>
  </>;
}

export default function Home() {
  return <Suspense fallback={<CatalogLoading />}><HomeContent /></Suspense>;
}
