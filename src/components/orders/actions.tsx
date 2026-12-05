"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { MarketDialog } from "@/components/market/dialog";
import { useHydrated } from "@/components/market/hydration";

async function responseData(response: Response) {
  return await response.json() as { id?: string; error?: string; pending?: boolean };
}

export function CheckoutForm({ skuId, confirmation, requestId }: { skuId: string; confirmation: string; requestId: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [accepted, setAccepted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  return <form className="order-actions" onSubmit={async (event) => {
    event.preventDefault();
    if (!accepted || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError("");

    const intent = `market.checkout.${confirmation}`;
    let id = requestId;
    // Keep the same request key after a timeout or a refresh in this tab.
    try {
      id = sessionStorage.getItem(intent) ?? requestId;
      sessionStorage.setItem(intent, id);
    } catch {
      // The key rendered with this form still covers in-page retries.
    }

    try {
      const response = await fetch("/api/orders", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skuId, requestId: id, confirmation, accepted: true }),
      });
      const data = await responseData(response);
      if (response.ok && data.id) {
        try { sessionStorage.removeItem(intent); } catch { /* The confirmed order already exists. */ }
        router.replace(`/account/orders/${data.id}`);
        return;
      }
      setError(data.error ?? "订单未提交，请重试。");
      if (response.status === 409) setAccepted(false);
    } catch {
      setError("暂时无法确认提交结果。重试会继续使用同一次提交。");
    }
    inFlight.current = false;
    setPending(false);
  }}>
    <label className="admin-check-row">
      <input type="checkbox" required checked={accepted} disabled={pending} onChange={(event) => setAccepted(event.currentTarget.checked)} />
      <span>我已核对总价、交付信息、使用限制和退款条款</span>
    </label>
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="admin-actions">
      <button className="button button-primary" type="submit" disabled={!hydrated || !accepted || pending}>
        {pending ? "提交中…" : "提交订单"}
      </button>
      {error && !accepted && <button className="button button-secondary" type="button" onClick={() => router.refresh()}>刷新结账信息</button>}
    </div>
  </form>;
}

export function CancelOrderButton({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return <MarketDialog title="取消这笔订单？" trigger="取消订单" triggerClass="button button-secondary">
    <p>如果之后仍需要此规格，请重新结账。</p>
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="admin-actions">
      <button className="button button-primary" disabled={busy} type="button" onClick={async () => {
        setBusy(true);
        setError("");
        try {
          const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" });
          const data = await responseData(response);
          if (response.ok && data.id) {
            router.refresh();
            if (!data.pending) return;
            setError("正在核验微信支付与关单结果，请查看付款结果。");
            setBusy(false);
            return;
          }
          setError(data.error ?? "取消未完成，请重试。");
        } catch {
          setError("取消未完成，请重试。");
        }
        setBusy(false);
      }}>{busy ? "处理中…" : "确认取消"}</button>
    </div>
  </MarketDialog>;
}
