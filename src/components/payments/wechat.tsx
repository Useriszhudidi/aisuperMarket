"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useHydrated } from "@/components/market/hydration";

export function WeChatActions({ id, qr, expiresAt, canStart }: { id: string; qr: string | null; expiresAt: number; canStart: boolean }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const inflight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const check = () => {
      if (Date.now() < expiresAt) return;
      setExpired(true);
      if (qr) router.refresh();
    };
    const timer = window.setTimeout(check, Math.max(0, expiresAt - Date.now()));
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [expiresAt, qr, router]);
  const action = canStart && !expired ? "start" : "check";
  return <div className="order-actions">
    {qr && !expired && <div className="mb-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- generated locally from verified WeChat code_url */}
      <img src={qr} alt="微信支付二维码" width={240} height={240} className="block max-w-full rounded-[var(--radius-control)] border border-[var(--line)]" />
      <p className="field-hint mt-2">手机浏览时，请用另一台设备上的微信扫码。</p>
    </div>}
    {expired && <p className="field-hint" role="status">付款时间已结束，可以查询渠道结果。</p>}
    <button type="button" className="button button-primary" disabled={!hydrated || busy} onClick={async () => {
      if (inflight.current) return;
      inflight.current = true;
      setBusy(true);
      setMessage("");
      try {
        const response = await fetch(`/api/orders/${encodeURIComponent(id)}/payment/wechat?action=${action}`, { method: "POST" });
        if (response.ok) {
          router.refresh();
          setMessage(action === "check" ? "已请求核验，请查看当前状态。" : "");
        } else {
          const data = await response.json() as { error?: string };
          setMessage(data.error ?? "暂时无法查询微信支付。");
        }
      } catch {
        setMessage("结果待核验，请稍后查询。");
      } finally {
        inflight.current = false;
        setBusy(false);
      }
    }}>{busy ? "处理中…" : action === "start" ? "获取微信支付二维码" : qr && !expired ? "我已付款，查询结果" : "查询微信支付结果"}</button>
    {message && <p className="field-hint" role="status">{message}</p>}
  </div>;
}
