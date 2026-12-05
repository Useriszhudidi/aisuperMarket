"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { useHydrated } from "@/components/market/hydration";
import { scenarios } from "@/lib/catalog/types";
import { deliveryOptions, yuanToCents } from "@/lib/guide/contract";

type Fields = Record<string, string | number | boolean | undefined>;

export function DemandActionForm({ endpoint, label, children, values = {}, mode, next, primary = false }: {
  endpoint: string; label: string; children?: ReactNode; values?: Fields; mode?: "quote" | "manual" | "customer";
  next?: "/account/demands" | "/account/orders" | "/admin/demands"; primary?: boolean;
}) {
  const hydrated = useHydrated();
  const router = useRouter();
  const pending = useRef(false);
  const requestId = useRef("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <form className="aftercare-form" onSubmit={async (event) => {
    event.preventDefault();
    if (pending.current) return;
    const fields = Object.fromEntries([...new FormData(event.currentTarget)].filter(([, value]) => typeof value === "string" && value.trim())) as Record<string, string>;
    const data: Fields = { ...fields, ...values };
    setError("");
    if (mode) {
      requestId.current ||= crypto.randomUUID();
      data.requestId = requestId.current;
    }
    if (mode === "quote") {
      const amount = yuanToCents(fields.amount ?? "");
      if (!amount) { setError("请输入有效报价金额，最多两位小数。"); return; }
      delete data.amount;
      data.amountCents = amount;
      data.expiresAt = `${fields.expiresAt}:00+08:00`;
    }
    if (mode === "manual" || mode === "customer") {
      const min = fields.budgetMin ? yuanToCents(fields.budgetMin) : undefined;
      const max = fields.budgetMax ? yuanToCents(fields.budgetMax) : undefined;
      if ((fields.budgetMin && min === undefined) || (fields.budgetMax && max === undefined) ||
          (min !== undefined && max !== undefined && min > max)) { setError("请填写有效预算范围，最低预算不得超过最高预算。"); return; }
      delete data.budgetMin;
      delete data.budgetMax;
      data.budgetMinCents = min;
      data.budgetCents = max;
    }
    pending.current = true;
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const output = await response.json() as { id?: string; error?: string };
      if (!response.ok) { setError(output.error ?? "暂时无法提交，请核对后重试。"); return; }
      if (next && output.id) router.push(`${next}/${encodeURIComponent(output.id)}`);
      else window.location.reload();
    } catch { setError("暂无法确认提交结果，请查询进度或重试。"); }
    finally { pending.current = false; setBusy(false); }
  }}>
    {children}
    {error && <p role="alert" className="field-error">{error}</p>}
    <button type="submit" className={`button button-${primary ? "primary" : "secondary"}`} disabled={!hydrated || busy}>{busy ? "处理中…" : label}</button>
  </form>;
}

export function DemandConditions() {
  return <>
    <div className="field-row">
      <label className="field"><span>使用场景</span><select name="scenario"><option value="">请选择</option>
        {scenarios.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label className="field"><span>期望交付类型</span><select name="deliveryKind"><option value="">不限</option>
        {deliveryOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    </div>
    <div className="field-row">
      <label className="field"><span>最低预算（元）</span><input name="budgetMin" inputMode="decimal" maxLength={12} /></label>
      <label className="field"><span>最高预算（元）</span><input name="budgetMax" inputMode="decimal" maxLength={12} /></label>
    </div>
    <label className="field"><span>交付要求</span><textarea name="deliveryRequirements" maxLength={800}
      placeholder="补充期望交付时间、实施范围或验收条件" /></label>
  </>;
}
