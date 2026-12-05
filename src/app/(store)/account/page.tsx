import type { Metadata } from "next";
import { Suspense } from "react";
import { SignOut } from "@/components/market/auth-form";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { canReadAdmin, roleLabels } from "@/lib/auth/permissions";
import { requireViewer } from "@/lib/auth/viewer";

export const metadata: Metadata = { title: "个人中心" };

async function AccountContent() {
  const account = await requireViewer();
  return <div className="wrap page-space">
    <header className="page-heading"><h1>个人中心</h1><p>账号资料和登录管理。</p></header>
    <section className="form-panel auth-panel" aria-labelledby="profile-title">
      <h2 id="profile-title">账号资料</h2>
      <dl className="summary-list">
        <div><dt>昵称</dt><dd>{account.name}</dd></div>
        <div><dt>邮箱</dt><dd>{account.email}</dd></div>
        <div><dt>邮箱状态</dt><dd>{account.emailVerified ? "已验证" : "待验证 · 通知渠道未开通"}</dd></div>
        <div><dt>账号标识</dt><dd><code>{account.id}</code></dd></div>
        <div><dt>角色</dt><dd>{roleLabels[account.role]}</dd></div>
      </dl>
      <div className="order-actions"><TextLink href="/account/orders">查看我的订单</TextLink><TextLink href="/account/support">我的售后</TextLink><TextLink href="/account/demands">我的需求</TextLink></div>
      {canReadAdmin(account.role) && <TextLink href="/admin">前往管理后台</TextLink>}
      <SignOut />
    </section>
  </div>;
}

export default function AccountPage() {
  return <Suspense fallback={<CatalogLoading detail />}><AccountContent /></Suspense>;
}
