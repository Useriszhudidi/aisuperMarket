"use client";

import Link from "next/link";
import { StatePanel } from "@/components/market/ui";

export default function ErrorPage() {
  return <div className="wrap page-space">
    <StatePanel heading="h1" kind="error" icon="alert" title="页面暂时无法加载" description="可以重新加载，或返回商城继续浏览。"
      action={<div className="button-row"><button type="button" className="button button-primary" onClick={() => window.location.reload()}>重新加载</button>
        <Link href="/market" className="button button-secondary">返回商城</Link></div>} />
  </div>;
}
