"use client";

import { useRef, useState } from "react";
import type { CustomerUse } from "@prisma/client";
import { useHydrated } from "@/components/market/hydration";

export function CustomerFollowupForm({ customerId, purpose, nextTime, ownerId, owners }: {
  customerId: string; purpose?: CustomerUse | null; nextTime?: string; ownerId?: string; owners?: { id: string; name: string }[];
}) {
  const hydrated = useHydrated();
  const requestId = useRef("");
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <form className="aftercare-form" onSubmit={async (event) => {
    event.preventDefault();
    if (pending.current) return;
    const data = new FormData(event.currentTarget);
    const timing = data.get("next");
    requestId.current ||= crypto.randomUUID();
    setError("");
    pending.current = true;
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/customers/${customerId}/followup`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: requestId.current, note: data.get("note"), purpose: data.get("purpose") || null,
          nextFollowupAt: timing ? `${timing}:00+08:00` : null, ownerId: data.get("ownerId") || undefined }),
      });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        setError(result.error ?? "暂时无法保存，请重试。");
        return;
      }
      window.location.reload();
    } catch { setError("暂时无法确认保存结果，请查看跟进记录。"); }
    finally { pending.current = false; setBusy(false); }
  }}>
    <label className="field"><span>跟进备注</span><textarea name="note" required minLength={2} maxLength={800} /></label>
    <div className="field-row">
      <label className="field"><span>客户用途</span><select name="purpose" defaultValue={purpose ?? ""}>
        <option value="">未确认</option><option value="PERSONAL">个人</option><option value="BUSINESS">企业</option>
      </select></label>
      <label className="field"><span>下次跟进（北京时间）</span><input type="datetime-local" name="next" defaultValue={nextTime} /></label>
    </div>
    {owners && <label className="field"><span>负责人</span><select name="ownerId" defaultValue={ownerId ?? ""}>
      <option value="">保留负责人</option>{owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
    </select></label>}
    <p className="field-hint">备注仅供授权运营人员查看。请勿录入联系人资料、账户凭证或付款凭证。</p>
    {error && <p role="alert" className="field-error">{error}</p>}
    <button className="button button-primary" type="submit" disabled={!hydrated || busy}>{busy ? "保存中…" : "保存跟进"}</button>
  </form>;
}
