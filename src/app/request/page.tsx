import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CatalogLoading } from "@/components/market/ui";
import { Icon } from "@/components/market/icon";
import { RequestForm } from "@/components/market/request-form";
import { getCatalog } from "@/lib/catalog/source";

export const metadata: Metadata = { title: "AI 需求导购" };

async function RequestContent() {
  const catalog = await getCatalog();
  return <div className="wrap page-space">
    <nav className="breadcrumbs" aria-label="当前位置"><Link href="/">首页</Link><Icon name="chevron" size={13} />
      <span aria-current="page">AI 需求导购</span></nav>
    <header className="page-heading"><h1>AI 需求导购</h1><p>告诉我们你想完成的工作，按用途和预算查找适合的商品。</p></header>
    <RequestForm products={catalog.products} preview={catalog.preview} />
  </div>;
}

export default function RequestPage() {
  return <Suspense fallback={<CatalogLoading />}><RequestContent /></Suspense>;
}
