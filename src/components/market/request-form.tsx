"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { matchProducts } from "@/lib/catalog/search";
import { scenarios, type Product, type ScenarioId } from "@/lib/catalog/types";
import { useHydrated } from "./hydration";
import { Icon } from "./icon";
import { useIntentDraft } from "./intent";
import { ProductCard } from "./product-card";
import { PreviewNote, StatePanel, TextLink } from "./ui";

export function RequestForm({ products, preview }: { products: readonly Product[]; preview: boolean }) {
  const { draft, setDraft } = useIntentDraft();
  const hydrated = useHydrated();
  const [results, setResults] = useState<readonly Product[] | null>(null);
  const [error, setError] = useState("");
  const resultsHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (results !== null) resultsHeading.current?.focus();
  }, [results]);

  return <div className="request-content">
    <div className="form-layout">
      <form className="form-panel" aria-labelledby="need-fields" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const intent = String(data.get("intent") ?? "").trim();
        const scenario = String(data.get("scenario") ?? "") as ScenarioId | "";
        const amount = String(data.get("budget") ?? "");
        if (!intent) {
          setError("请填写你希望解决的问题。");
          setResults(null);
          event.currentTarget.querySelector("textarea")?.focus();
          return;
        }
        setError("");
        setDraft(intent);
        setResults(matchProducts(products, intent, scenario, amount ? Math.round(Number(amount) * 100) : null));
      }}>
        <h2 id="need-fields">描述你的需求</h2>
        <label className="field">
          <span>你希望完成什么？ <span className="required">必填</span></span>
          <textarea name="intent" placeholder="例如：把每周会议录音整理成纪要和待办事项" maxLength={240}
            required defaultValue={draft} aria-invalid={Boolean(error)} aria-describedby={error ? "intent-error need-hint" : "need-hint"}
            onChange={() => { if (error) setError(""); }} />
        </label>
        {error && <p id="intent-error" className="field-error" role="alert">{error}</p>}
        <p id="need-hint" className="field-hint">最多 240 字。请勿添加联系方式或业务敏感信息。</p>
        <div className="field-row">
          <label className="field"><span>使用场景 <span className="optional">选填</span></span>
            <select name="scenario" defaultValue=""><option value="">让系统按描述匹配</option>
              {scenarios.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select>
          </label>
          <label className="field"><span>预算上限（元） <span className="optional">选填</span></span>
            <input type="number" name="budget" min="0" max="10000000" step="0.01" placeholder="例如：200" />
          </label>
        </div>
        <p className="field-hint">填写预算后，仅匹配至少有一档固定价符合预算的商品。预算按单次购买金额计算。</p>
        <button type="submit" disabled={!hydrated} className="button button-primary"><Icon name="sparkle" size={18} />匹配商品</button>
      </form>
      <aside className="form-aside">
        <span className="aside-icon"><Icon name="workflow" size={24} /></span>
        <h2>按用途匹配目录商品</h2>
        <p>当前使用场景和关键词在本机匹配商品，最多展示 4 件。可进入详情查看具体规格与计费周期。</p>
        <TextLink href="/market">直接浏览商品</TextLink>
        <div className="aside-divider" />
        <h3>需要团队项目方案？</h3>
        <TextLink href="/enterprise">查看企业定制</TextLink>
      </aside>
    </div>
    <div className="sr-only" role="status">{results === null ? "" : `匹配到 ${results.length} 件商品。`}</div>
    {results !== null && <section className="request-results" aria-labelledby="request-results-heading">
      <div className="section-heading"><h2 id="request-results-heading" ref={resultsHeading} tabIndex={-1}>匹配结果</h2>{preview && <PreviewNote>开发样例</PreviewNote>}</div>
      {results.length ? <div className="product-grid">{results.map((product) => <ProductCard key={product.slug} product={product} />)}</div>
        : <StatePanel title={preview ? "暂未匹配到商品" : "商品目录暂未开放"} description={preview ?
          "可以补充场景、调整预算，或通过企业定制入口整理项目需求。" : "可通过企业定制入口查看项目需求模板。"}
          action={<Link href="/enterprise" className="button button-secondary">查看企业定制</Link>} />}
    </section>}
  </div>;
}
