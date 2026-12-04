"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useHydrated } from "@/components/market/hydration";

export function MockPayButton({ id, checking = false }: { id: string; checking?: boolean }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const inflight = useRef(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  return <div className="order-actions">
    <button type="button" className="button button-primary" disabled={!hydrated || pending} onClick={async () => {
      if (inflight.current) return;
      inflight.current = true;
      setPending(true);
      setMessage("");
      try {
        const response = await fetch(`/api/orders/${encodeURIComponent(id)}/payment/mock`, { method: "POST" });
        const value = await response.json() as { error?: string };
        if (response.ok) {
          router.push(`/account/orders/${id}/payment`);
          router.refresh();
          return;
        }
        setMessage(value.error ?? "结果尚未确认，请查询订单。");
      } catch {
        setMessage("结果尚未确认，请查询订单。");
      }
      inflight.current = false;
      setPending(false);
    }}>{pending ? "处理中…" : checking ? "核查模拟支付" : "模拟支付（开发）"}</button>
    {message && <p className="field-error" role="alert">{message}</p>}
  </div>;
}

const outcomeLabels: Record<string, string> = {
  VERIFIED: "已核验到账。请查看采购任务状态。",
  EXCEPTION: "已保留异常记录。请在异常队列核查。",
  IGNORED: "已处理该流水。可通过流水号查询历史结果。",
};

export function VerifyStatementForm({ orderId = "", merchantRef }: { orderId?: string; merchantRef: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);

  return <form className="form-panel admin-edit payment-review" onSubmit={async (event) => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const cents = text("amountCents");
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/payments/manual/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: text("orderId"), orderNumber: text("orderNumber"),
          merchantRef: text("merchantRef"), externalRef: text("externalRef"),
          state: text("state"), amountCents: cents ? Number(cents) : undefined,
          currencyCode: text("currencyCode") || undefined, receivedAt: text("receivedAt") || undefined,
          evidenceType: text("evidenceType"), evidenceRef: text("evidenceRef"), attested: form.has("attested"),
        }),
      });
      const value = await response.json() as { error?: string; outcome?: string };
      setError(!response.ok);
      setMessage(response.ok ? outcomeLabels[value.outcome ?? ""] ?? "核验结果已记录。" : value.error ?? "核验未完成。");
      if (response.ok) router.refresh();
    } catch {
      setError(true);
      setMessage("核验结果未确认。请先查询原流水。");
    } finally {
      setPending(false);
    }
  }}>
    <p className="field-hint">以银行实际入账流水或正式商户账单为准。客户截图不作为入账依据。到账时填写实收金额、币种和渠道入账时间。</p>
    <div className="admin-field-grid">
      <label className="field"><span>本地订单标识</span><input name="orderId" defaultValue={orderId} maxLength={100} required /></label>
      <label className="field"><span>账单对应订单号</span><input name="orderNumber" maxLength={100} required /></label>
      <label className="field"><span>收款商户标识</span><input name="merchantRef" placeholder={merchantRef} maxLength={100} required /></label>
      <label className="field"><span>正式渠道流水号</span><input name="externalRef" maxLength={120} required /></label>
      <label className="field"><span>正式渠道状态</span><select name="state" defaultValue="UNKNOWN"><option value="UNKNOWN">未知，待查单</option>
        <option value="SUCCEEDED">已确认实际入账</option><option value="FAILED">渠道确认失败</option><option value="CLOSED">渠道确认关闭</option></select></label>
      <label className="field"><span>实收金额（整数分）</span><input name="amountCents" type="number" min={1} step={1} max={2147483647} /></label>
      <label className="field"><span>渠道币种</span><input name="currencyCode" placeholder="CNY" maxLength={3} /></label>
      <label className="field"><span>渠道入账时间（含时区）</span><input name="receivedAt" placeholder="2026-12-04T23:00:00+08:00" /></label>
      <label className="field"><span>凭证来源</span><select name="evidenceType"><option value="BANK_STATEMENT">银行入账流水</option>
        <option value="MERCHANT_LEDGER">正式商户账单</option></select></label>
      <label className="field"><span>正式账单内部引用</span><input name="evidenceRef" maxLength={120} required /></label>
    </div>
    <label className="admin-check-row"><input type="checkbox" name="attested" required />
      <span>我已核对正式渠道账单中的商户、订单、流水及核验状态</span></label>
    {message && <p className={error ? "field-error" : "field-hint"} role={error ? "alert" : "status"}>{message}</p>}
    <div className="admin-actions"><button className="button button-primary" type="submit" disabled={!hydrated || pending}>
      {pending ? "核验中…" : "记录核验结果"}</button></div>
  </form>;
}
