import Link from "next/link";
import Image from "next/image";
import type { ReactNode } from "react";
import { entryPrice } from "@/lib/catalog/search";
import type { Artwork, Product } from "@/lib/catalog/types";
import { Icon } from "./icon";
import { Price } from "./ui";

export function ProductArtwork({ art, coverUrl, sizes = "(max-width: 768px) 50vw, 33vw" }: {
  art: Artwork; coverUrl?: string; sizes?: string;
}) {
  return <div className={`product-art${coverUrl ? "" : ` art-${art}`}`}>
    {coverUrl ? <Image src={coverUrl} alt="" fill sizes={sizes} referrerPolicy="no-referrer" unoptimized />
      : <span className="art-caption">类别概念图</span>}
  </div>;
}

export function ProductCard({ product, quoteOnly = false, matchedSkuId, details }: {
  product: Product; quoteOnly?: boolean; matchedSkuId?: string; details?: ReactNode;
}) {
  const matchedSku = product.skus.find(({ id }) => id === matchedSkuId);
  const price = matchedSku?.price ?? (quoteOnly ? undefined : entryPrice(product));
  const target = matchedSku ?? (quoteOnly ? product.skus.find((sku) => sku.price.mode === "quote") : undefined);
  const detail = `/product/${product.slug}${target ? `?sku=${encodeURIComponent(target.id)}` : ""}`;
  const multiplePrices = !matchedSku && product.skus.filter((sku) => sku.price.mode === "fixed").length > 1;

  return <article className="product-card">
    <ProductArtwork art={product.artwork} coverUrl={product.coverUrl}
      sizes={details ? "(max-width: 680px) 100vw, 33vw" : undefined} />
    <div className="product-copy">
      <h3>{product.name}</h3>
      <p className="product-summary">{product.summary}</p>
      <p className="product-meta"><span>{product.categoryName}</span><span>{matchedSku?.deliveryLabel ?? product.deliveryType}</span>
        {product.demo && <span className="demo-label">演示</span>}</p>
      {details}
      <div className="product-bottom"><Price price={price} from={multiplePrices} />
        <Link className="product-link card-action" href={detail}>查看详情<span className="sr-only">：{product.name}</span>
          <Icon name="chevron" size={14} /></Link>
      </div>
    </div>
  </article>;
}
