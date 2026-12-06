"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function PurchaseFundingForm({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return <form className="admin-edit" onSubmit={async (event) => {
    event.preventDefault();
    if (busy) return;
    const f = new FormData(event.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/admin/aftercare/${id}/funding`, { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          bankReference: f.get("bankReference"), settlementRef: f.get("settlementRef"), settledCents: Number(f.get("settledCents")),
          confirmedCents: Number(f.get("confirmedCents")), refundReserveCents: Number(f.get("refundReserveCents")),
          expiresAt: f.get("expiresAt"), attested: f.has("attested"),
        }) });
      const value = await response.json() as { error?: string };
      setMessage(response.ok ? "资金依据已记录。" : value.error ?? "暂时无法确认资金。");
      if (response.ok) router.refresh();
    } catch { setMessage("暂时无法确认资金。"); } finally { setBusy(false); }
  }}>
    <p className="field-hint">使用唯一银行入账流水及渠道结算凭证。提交金额须来自实际已核验的可用资金。</p>
    <div className="admin-field-grid">
      <label className="field"><span>唯一银行入账流水引用</span><input name="bankReference" maxLength={120} required /></label>
      <label className="field"><span>渠道结算凭证引用</span><input name="settlementRef" maxLength={120} required /></label>
      <label className="field"><span>已结算金额（分）</span><input name="settledCents" type="number" min={1} max={2147483647} required /></label>
      <label className="field"><span>核验可用资金（分）</span><input name="confirmedCents" type="number" min={1} max={2147483647} required /></label>
      <label className="field"><span>退款储备（分）</span><input name="refundReserveCents" type="number" min={0} max={2147483647} required /></label>
      <label className="field"><span>有效至（含时区）</span><input name="expiresAt" placeholder="YYYY-MM-DDTHH:mm:ss+08:00" required /></label>
    </div>
    <label className="admin-check-row"><input name="attested" type="checkbox" required />我已核对银行实际可支配资金和渠道结算凭证</label>
    <button className="button button-primary" disabled={busy}>确认可用资金</button>
    {message && <p className="field-hint" role="status">{message}</p>}
  </form>;
}
