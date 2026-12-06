import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Icon } from "@/components/market/icon";
import { ProductOptions } from "@/components/market/product-options";
import { CatalogLoading, PreviewNote } from "@/components/market/ui";
import { marketUrl } from "@/lib/catalog/search";
import { manualChannel } from "@/server/payments/config";
import { checkoutOpen } from "@/server/orders/policy";
import { getCatalog } from "@/lib/catalog/source";
import { scenarios } from "@/lib/catalog/types";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ sku?: string | string[] }>;
};
export const metadata: Metadata = { title: "商品详情" };

async function ProductContent({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const catalog = await getCatalog({ slug, take: 1 });
  const product = catalog.products.find((item) => item.slug === slug);
  if (!product) notFound();
  const initialSku = product.skus.find(({ id }) => id === query.sku)?.id ?? product.skus[0].id;

  return <div className="wrap page-space">
    <nav className="breadcrumbs" aria-label="当前位置"><Link href="/">首页</Link><Icon name="chevron" size={13} />
      <Link href="/market">全部商品</Link><Icon name="chevron" size={13} />
      <span aria-current="page">{product.name}</span></nav>
    <header className="page-heading detail-heading">
      <h1>{product.name}</h1><p>{product.summary}</p>
      <div className="detail-meta">
        <Link className="category-label" href={marketUrl({ category: product.category })}>{product.categoryName}</Link>
        {product.demo && <PreviewNote>开发演示 · {product.deliveryType}</PreviewNote>}
      </div>
    </header>
    <div className="detail-grid">
      <ProductOptions key={`${slug}/${initialSku}`} skus={product.skus} artwork={product.artwork}
        coverUrl={product.coverUrl} preview={Boolean(product.demo)} initialSku={initialSku} checkoutEnabled={checkoutOpen} manualPayments={Boolean(manualChannel)} />
      <section className="detail-panel product-overview" aria-labelledby="overview-heading">
        <h2 id="overview-heading">商品介绍</h2><p>{product.description}</p>
        <h3>适用人群</h3><p>{product.audience}</p>
        {product.detailMedia?.length ? <div className="detail-gallery">{product.detailMedia.map((src, index) =>
          <Image key={src} src={src} alt={`${product.name}详情图 ${index + 1}`} width={640} height={420}
            referrerPolicy="no-referrer" unoptimized />)}</div> : null}
        <div className="detail-scenarios" aria-label="适用场景">{scenarios.filter(({ id }) => product.scenarios.includes(id))
          .map(({ id, name }) => <Link key={id} href={marketUrl({ scenario: id })}>{name}<Icon name="chevron" size={13} /></Link>)}</div>
      </section>
    </div>
  </div>;
}

export default function ProductPage(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><ProductContent {...props} /></Suspense>;
}
