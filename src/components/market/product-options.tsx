"use client";

import Link from "next/link";
import { useState } from "react";
import type { Product } from "@/lib/catalog/types";
import { MarketDialog } from "./dialog";
import { Icon } from "./icon";
import { ProductArtwork } from "./product-card";
import { PreviewNote, Price } from "./ui";

type OptionDetails = Pick<Product, "name" | "skus" | "artwork" | "coverUrl"> & { preview: boolean; initialSku: string };

export function ProductOptions({ name, skus, artwork, coverUrl, preview, initialSku }: OptionDetails) {
  const [selected, setSelected] = useState(initialSku);
  const sku = skus.find(({ id }) => id === selected) ?? skus[0];
  const quote = sku.price.mode === "quote";

  return <>
    <div className="product-detail-art"><ProductArtwork art={artwork} coverUrl={coverUrl} />
      <dl className="delivery-overview">
        <div><dt><Icon name="box" size={18} />交付内容</dt><dd>{sku.delivery}</dd></div>
        <div><dt><Icon name="clock" size={18} />预计交付</dt><dd>{sku.timing}</dd></div>
      </dl>
    </div>
    <div className="sku-panel">
      <fieldset className="sku-options">
        <legend>选择规格</legend>
        {skus.map((option) => <label className="sku-option" key={option.id}>
          <input type="radio" name="sku" value={option.id} checked={selected === option.id} onChange={() => setSelected(option.id)} />
          <span className="sku-label"><strong>{option.name}</strong><small>{option.description}</small></span>
          <Price price={option.price} />
        </label>)}
      </fieldset>
      <div className="sku-total">
        <div aria-live="polite" aria-atomic="true"><span>当前规格</span><strong>{sku.name}</strong></div>
        <Price price={sku.price} />
      </div>
      {quote ? <Link href="/enterprise" className="button button-primary sku-action">查看询价入口<Icon name="arrow" size={17} /></Link> :
        <MarketDialog title="购买规格预览" triggerClass="button button-primary sku-action"
          trigger={<>预览购买规格<Icon name="arrow" size={17} /></>}>
          <dl className="summary-list">
            <div><dt>商品</dt><dd>{name}</dd></div>
            <div><dt>规格</dt><dd>{sku.name}</dd></div>
            <div><dt>{preview ? "演示单价" : "规格单价"}</dt><dd><Price price={sku.price} /></dd></div>
          </dl>
          <p>下单与付款暂未开放。</p>
        </MarketDialog>}
      <PreviewNote>{preview ? "开发演示 · 下单与付款暂未开放" : "下单与付款暂未开放"}</PreviewNote>
    </div>
    <section className="detail-panel" aria-labelledby="terms-heading">
      <h2 id="terms-heading">使用限制与售后</h2>
      <dl className="summary-list"><div><dt>使用限制</dt><dd>{sku.limits}</dd></div>
        <div><dt>售后条款</dt><dd>{sku.support}{sku.refundPolicyVersion && <>（版本 {sku.refundPolicyVersion}）</>}</dd></div></dl>
    </section>
  </>;
}
