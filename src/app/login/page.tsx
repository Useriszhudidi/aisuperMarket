import type { Metadata } from "next";
import { Suspense } from "react";
import { CatalogLoading } from "@/components/market/ui";
import { safeLoginReturn } from "@/lib/orders/validation";
import { AuthForm } from "@/components/market/auth-form";

export const metadata: Metadata = { title: "登录" };

type Props = { searchParams: Promise<{ next?: string | string[] }> };

async function LoginContent({ searchParams }: Props) {
  const query = await searchParams;
  return <div className="wrap page-space">
    <header className="page-heading"><h1>登录</h1><p>登录后可查看自己的账号信息。</p></header>
    <AuthForm afterLogin={safeLoginReturn(query.next)} />
  </div>;
}


export default function LoginPage(props: Props) {
  return <Suspense fallback={<CatalogLoading detail />}><LoginContent {...props} /></Suspense>;
}
