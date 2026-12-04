import Link from "next/link";
import { entryPrice } from "@/lib/catalog/search";
import { categories, type Artwork, type Product } from "@/lib/catalog/types";
import { Icon } from "./icon";
import { Price } from "./ui";

export function ProductArtwork({ art }: { art: Artwork }) {
  return <div className={`product-art art-${art}`} aria-hidden="true" />;
}

export function ProductCard({ product, quoteOnly = false }: { product: Product; quoteOnly?: boolean }) {
  const category = categories.find(({ id }) => id === product.category);
  const price = quoteOnly ? undefined : entryPrice(product);
  const quoteSku = quoteOnly ? product.skus.find((sku) => sku.price.mode === "quote") : undefined;
  const detail = `/product/${product.slug}${quoteSku ? `?sku=${encodeURIComponent(quoteSku.id)}` : ""}`;
  const multiplePrices = product.skus.filter((sku) => sku.price.mode === "fixed").length > 1;

  return <article className="product-card">
    <ProductArtwork art={product.artwork} />
    <div className="product-copy">
      <p className="product-meta">{category?.name}<span aria-hidden="true">·</span>{product.deliveryType}</p>
      <h3>{product.name}</h3>
      <p className="product-summary">{product.summary}</p>
      <div className="product-bottom"><Price price={price} from={multiplePrices} />
        <Link className="product-link card-action" href={detail}>查看详情<span className="sr-only">：{product.name}</span>
          <Icon name="chevron" size={14} /></Link>
      </div>
    </div>
  </article>;
}
