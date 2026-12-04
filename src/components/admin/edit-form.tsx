"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useHydrated } from "@/components/market/hydration";

export function EditForm({ resource, id, revision, children }: {
  resource: string; id?: string; revision?: string; children: ReactNode;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  return <form className="form-panel admin-edit" onSubmit={async (event) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const body = { ...Object.fromEntries(form), scenes: form.getAll("scenes").join(","), id, revision };
    try {
      const result = await fetch(`/api/admin/${resource}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await result.json() as { id?: string; error?: string };
      if (!result.ok || !data.id) setError(data.error ?? "保存未完成，请重试。");
      else {
        router.replace(`/admin/${resource}`);
        router.refresh();
      }
    } catch {
      setError("服务暂时不可用，请重试。");
    } finally {
      setPending(false);
    }
  }}>
    {children}
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="admin-actions">
      <button type="submit" className="button button-primary" disabled={!hydrated || pending}>{pending ? "保存中…" : "保存"}</button>
      <Link className="button button-secondary" href={`/admin/${resource}`}>返回列表</Link>
    </div>
  </form>;
}
