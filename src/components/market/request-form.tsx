"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  audienceLabels, billingLabels, deliveryOptions, guideInput, maxIntentLength, restrictionLabels, yuanToCents,
  type Evidence, type GuideInput,
} from "@/lib/guide/contract";
import { formatYuan } from "@/lib/catalog/format";
import { scenarios } from "@/lib/catalog/types";
import type { GuideResult } from "@/server/guide/recommend";
import { useHydrated } from "./hydration";
import { Icon } from "./icon";
import { useIntentDraft } from "./intent";
import { ProductCard } from "./product-card";
import { CatalogLoading, PreviewNote, StatePanel, TextLink } from "./ui";

const examples = [
  ["整理会议纪要", "把会议录音整理成会议纪要和待办事项，个人使用，预算 200 元。"],
  ["给视频加字幕", "为短视频自动生成字幕，单次购买预算 150 元。"],
  ["客服工单分流", "为团队整理客服工单和处理流程，需要工作流模板。"],
] as const;
const evidenceLabels: Record<Evidence, string> = {
  name: "名称或规格与描述相符", keywords: "商品功能符合关键词", scenario: "适用场景相符",
  audience: "适用人群相符", budget: "单次购买金额在预算内", delivery: "符合交付方式",
  restriction: "公开条款明确支持使用要求", quote: "需人工报价",
};
const unmetLabels: Record<GuideResult["unmet"][number], string> = {
  catalog: "当前目录暂无公开商品。",
  topic: "目录中暂无与描述相关的商品。",
  scenario: "相关规格未覆盖所选使用场景。",
  budget: "部分相关规格超出单次购买预算。",
  quoteBudget: "询价规格尚无价格，无法确认符合预算。",
  audience: "相关规格的适用人群与所选用途不同。",
  delivery: "相关规格未提供所选交付方式。",
  restriction: "公开的规格条款未确认所要求的使用条件。",
  qualification: "部分相关规格暂未达到固定价销售条件。",
};

function unmetItems(result: GuideResult) {
  return result.unmet.map((key) => <li key={key}>{unmetLabels[key]}</li>);
}

function AnalysisSummary({ result }: { result: GuideResult }) {
  const { analysis } = result;
  const names = analysis.scenarios.map((id) => scenarios.find((scene) => scene.id === id)?.name).filter(Boolean);
  return <section className="form-panel guide-analysis"><h3>需求分析</h3>
    <dl className="summary-list">
      <div><dt>场景</dt><dd>{names.length ? names.join("、") : "未指定"}</dd></div>
      <div><dt>单次预算上限</dt><dd>{analysis.budgetCents === null ? "未填写" : `¥${formatYuan(analysis.budgetCents)}`}</dd></div>
      <div><dt>用途</dt><dd>{analysis.audience ? audienceLabels[analysis.audience] : "未指定"}</dd></div>
      {analysis.deliveryKind && <div><dt>交付方式</dt><dd>{deliveryOptions.find(([key]) => key === analysis.deliveryKind)?.[1]}</dd></div>}
      {analysis.restrictions.length > 0 && <div><dt>使用要求</dt><dd>{analysis.restrictions.map((id) => restrictionLabels[id]).join("、")}</dd></div>}
      {analysis.keywords.length > 0 && <div><dt>需求关键词</dt><dd>{analysis.keywords.join("、")}</dd></div>}
    </dl>
    {result.mode === "assisted" && <PreviewNote>开发测试适配器 · 目录与价格由服务端核验</PreviewNote>}
  </section>;
}

function SubmitDemand({ input, authenticated }: { input: GuideInput; authenticated: boolean }) {
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const requestId = useRef("");
  const running = useRef(false);
  if (input.audience === "business") return null;
  if (!authenticated) return <TextLink href="/login?next=%2Frequest">登录后提交个人定制需求</TextLink>;
  if (saved) return <p role="status" className="review-status"><Icon name="check" size={18} />个人定制需求已提交。<TextLink href={`/account/demands/${saved}`}>查看处理进度</TextLink></p>;
  return <form className="aftercare-form" onSubmit={async (event) => {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    requestId.current ||= crypto.randomUUID();
    try {
      const response = await fetch("/api/guide/demand", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, audience: "personal", confirmed: true, fromGuide: true, requestId: requestId.current }) });
      const result = await response.json() as { id?: string; error?: string };
      if (response.ok && result.id) setSaved(result.id);
      else setError(result.error ?? "暂未提交，请稍后重试。");
    } catch { setError("提交结果暂不可确认，请重试。"); }
    finally { running.current = false; setBusy(false); }
  }}>
    <label className="admin-check-row"><input type="checkbox" required /><span>我确认保存本次描述和选填条件，用于个人定制需求。</span></label>
    {error && <p className="field-error" role="alert">{error}</p>}
    <button type="submit" className="button button-secondary" disabled={busy}>{busy ? "提交中…" : "提交个人定制需求"}</button>
  </form>;
}

export function RequestForm({ authenticated }: { authenticated: boolean }) {
  const { draft, setDraft, autoMatch, setAutoMatch } = useIntentDraft();
  const [intent, setIntent] = useState(draft);
  const hydrated = useHydrated();
  const [match, setMatch] = useState<{ result: GuideResult; input: GuideInput; revision: number }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | undefined>(undefined);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const intentField = useRef<HTMLTextAreaElement>(null);
  const conditions = useRef<HTMLDetailsElement>(null);

  const run = useCallback(async (input: GuideInput) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    setDraft(input.intent);
    try {
      const response = await fetch("/api/guide/recommend", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal: controller.signal,
      });
      const data: unknown = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setMatch(undefined);
        const issue = data as { error?: string };
        setError(issue.error ?? "暂时无法匹配，请稍后重试。");
      } else {
        setMatch((previous) => ({ result: data as GuideResult, input, revision: (previous?.revision ?? 0) + 1 }));
      }
    } catch {
      if (!controller.signal.aborted) { setMatch(undefined); setError("暂时无法匹配，请稍后重试。"); }
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }, [setDraft]);

  useEffect(() => {
    if (!autoMatch || !hydrated) return;
    const timer = setTimeout(() => {
      setAutoMatch(false);
      setIntent(draft);
      const parsed = guideInput.safeParse({ intent: draft });
      if (parsed.success) void run(parsed.data);
      else setError("请至少填写 2 个字描述需求。");
    }, 0);
    return () => clearTimeout(timer);
  }, [autoMatch, draft, hydrated, run, setAutoMatch]);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (match) resultsHeading.current?.focus();
  }, [match]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const get = (name: string) => String(fields.get(name) ?? "").trim() || undefined;
    const budget = get("budget");
    const budgetCents = budget === undefined ? undefined : yuanToCents(budget);
    const parsed = guideInput.safeParse({ intent, scenario: get("scenario"), audience: get("audience"), budgetCents,
      deliveryKind: get("deliveryKind"), restrictions: fields.getAll("restrictions") });
    if ((!parsed.success) || (budget !== undefined && budgetCents === undefined)) {
      if (budget !== undefined && budgetCents === undefined && conditions.current) conditions.current.open = true;
      setMatch(undefined);
      setError("请填写 2 至 240 字的需求，预算请输入最多两位小数的人民币金额。");
      return;
    }
    void run(parsed.data);
  }

  const result = match?.result;
  return <div className="request-content">
    <div className="form-layout guide-layout">
      <form className="form-panel" aria-labelledby="need-fields" onSubmit={submit}>
        <h2 id="need-fields">描述你的需求</h2>
        <label className="field"><span>你希望完成什么？</span>
          <textarea ref={intentField} name="intent" placeholder="例如：把会议录音整理成纪要和待办事项" maxLength={maxIntentLength}
            minLength={2} required value={intent} aria-describedby="need-hint" onChange={(event) => { setIntent(event.target.value); setError(""); }} />
        </label>
        <p id="need-hint" className="field-hint">最多 240 字。请勿填写联系方式、证件信息或业务密钥。</p>
        <div className="guide-examples" aria-label="示例需求">{examples.map(([label, value]) =>
          <button key={label} type="button" className="button button-secondary"
            onClick={() => { setIntent(value); setError(""); intentField.current?.focus(); }}>{label}</button>)}</div>
        <details className="guide-conditions" ref={conditions}>
          <summary>高级匹配条件 <span className="optional">选填</span></summary>
          <div className="field-row guide-fields">
            <label className="field"><span>使用场景（选填）</span><select name="scenario" defaultValue=""><option value="">按需求判断</option>
              {scenarios.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}</select></label>
            <label className="field"><span>用途（选填）</span><select name="audience" defaultValue=""><option value="">按需求判断</option>
              {Object.entries(audienceLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            <label className="field"><span>单次预算上限（元，选填）</span><input type="text" inputMode="decimal" name="budget" maxLength={11} placeholder="例如：200" /></label>
            <label className="field"><span>交付方式（选填）</span><select name="deliveryKind" defaultValue=""><option value="">不限</option>
              {deliveryOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          </div>
          <fieldset className="admin-checks guide-checks"><legend>使用要求（选填）</legend>
            <div>{Object.entries(restrictionLabels).map(([id, label]) => <label key={id} className="admin-check-row">
              <input type="checkbox" name="restrictions" value={id} />{label}</label>)}</div>
          </fieldset>
        </details>
        {error && <p role="alert" className="field-error">{error}</p>}
        <button type="submit" disabled={!hydrated || pending} className="button button-primary">
          <Icon name="sparkle" size={18} />{pending ? "匹配中…" : result ? "重新匹配" : "匹配商品"}
        </button>
      </form>
      <aside className="form-aside">
        <h2>按真实规格匹配</h2>
        <p>预算按该规格单次购买金额比较，固定周期套餐同时展示计费周期。询价规格的价格由人工确认。</p>
        <TextLink href="/market">直接浏览商品</TextLink>
        <div className="aside-divider" />
        <TextLink href="/enterprise">查看企业定制</TextLink>
      </aside>
    </div>
    <div className="sr-only" role="status">{pending ? "正在匹配目录商品" : result ? `匹配到 ${result.picks.length} 件商品。` : ""}</div>
    {pending && <div className="request-results" aria-label="正在匹配"><CatalogLoading /></div>}
    {!pending && match && result && <section className="request-results" aria-labelledby="request-results-heading">
      <div className="section-heading"><h2 id="request-results-heading" ref={resultsHeading} tabIndex={-1}>匹配结果</h2></div>
      <AnalysisSummary result={result} />
      {result.picks.length ? <>
        <div className="product-grid guide-product-grid">{result.picks.map(({ product, sku, evidence }) =>
          <ProductCard key={product.slug} product={product} matchedSkuId={sku.id} details={<div className="guide-card-details">
            <p><strong>匹配规格</strong> {sku.name}{sku.billingKind && ` · ${billingLabels[sku.billingKind]}`}</p>
            <p><strong>推荐理由</strong> {evidence.filter((key) => key !== "quote").map((key) => evidenceLabels[key]).join("；")}</p>
            <p><strong>使用限制</strong> {sku.limits}</p>
            {sku.price.mode === "quote" && <p className="field-hint">需人工报价</p>}
          </div>} />)}</div>
        {result.unmet.length > 0 && <div className="guide-unmet"><h3>未满足的条件</h3><ul>{unmetItems(result)}</ul></div>}
      </> : <div className="guide-empty">
        <StatePanel title="暂未匹配到商品" description="可以补充需求后重新匹配，或整理一份定制需求。"
          action={<div className="button-row">
            <button type="button" className="button button-secondary" onClick={() => { if (conditions.current) conditions.current.open = true; intentField.current?.focus(); }}>补充匹配条件</button>
            <Link href="/enterprise?type=guide" className="button button-primary">进入定制需求</Link>
          </div>} />
        {result.unmet.length > 0 && <div className="guide-unmet"><h3>未满足的条件</h3><ul>{unmetItems(result)}</ul></div>}
        <SubmitDemand key={match.revision} input={result.analysis.audience === "business" ? { ...match.input, audience: "business" } : match.input}
          authenticated={authenticated} />
      </div>}
    </section>}
  </div>;
}
