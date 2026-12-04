"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useHydrated } from "./hydration";

export function AuthForm({ register = false, afterLogin = "/account" }: { register?: boolean; afterLogin?: string }) {
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState(false);
  const [error, setError] = useState("");

  if (created) return <div className="form-panel auth-panel">
    <p className="review-status" role="status">账号已创建，可以登录。</p>
    <Link href="/login" className="button button-primary">前往登录</Link>
  </div>;

  return <form className="form-panel auth-panel" onSubmit={async (event) => {
    event.preventDefault();
    if (pending) return;
    setError("");
    setPending(true);
    const body = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await fetch(`/api/auth/${register ? "sign-up" : "sign-in"}/email`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await result.json() as { ok?: boolean; error?: string };
      if (!result.ok || !data.ok) setError(data.error ?? "操作未完成，请重试。");
      else if (register) setCreated(true);
      else {
        // Re-enter the route with the new cookie instead of reusing an anonymous redirect.
        window.location.replace(afterLogin);
      }
    } catch {
      setError("账号服务暂时不可用，请重试。");
    } finally {
      setPending(false);
    }
  }}>
    {register && <label className="field"><span>姓名或昵称</span><input name="name" maxLength={80} autoComplete="name" required /></label>}
    <label className="field"><span>邮箱</span><input type="email" name="email" maxLength={254} autoComplete="email" required /></label>
    <label className="field"><span>密码</span><input type="password" name="password" minLength={12} maxLength={128}
      autoComplete={register ? "new-password" : "current-password"} required /></label>
    {register && <p className="field-hint">使用至少 12 个字符。邮箱验证与密码找回暂未开放，请使用测试账号体验。</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    <button className="button button-primary" type="submit" disabled={!hydrated || pending}>
      {pending ? "处理中…" : register ? "创建账号" : "登录"}
    </button>
    {register ? <Link href="/login" className="text-link">已有账号，去登录</Link> :
      <><Link href="/register" className="text-link">创建账号</Link><p className="field-hint">密码找回暂未开放。</p></>}
  </form>;
}

export function SignOut() {
  const router = useRouter();
  const hydrated = useHydrated();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  return <div>
    <button className="button button-secondary" type="button" disabled={!hydrated || pending} onClick={async () => {
      setPending(true);
      setError("");
      try {
        const response = await fetch("/api/auth/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        if (!response.ok) throw new Error();
        router.replace("/login");
        router.refresh();
      } catch {
        setError("退出未完成，请重试。");
        setPending(false);
      }
    }}>退出登录</button>
    {error && <p className="field-error" role="alert">{error}</p>}
  </div>;
}
