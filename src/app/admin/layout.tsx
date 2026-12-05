import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { AdminDesktopNavigation, AdminMobileNavigation, type NavGroup } from "@/components/admin/navigation";
import { SignOut } from "@/components/market/auth-form";
import { Brand } from "@/components/market/header";
import { CatalogLoading } from "@/components/market/ui";
import { canManageCatalog, canManageUsers, roleLabels } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/viewer";
import { canViewPayments } from "@/server/payments/config";

export const metadata: Metadata = { robots: { index: false, follow: false } };

async function Workspace({ children }: { children: ReactNode }) {
  const { role } = await requireStaff();
  const operations = canManageCatalog(role);
  const groups: NavGroup[] = [
    { label: "经营总览", items: [
      { href: "/admin", label: "工作台" }, ...(operations ? [{ href: "/admin/analytics", label: "经营分析" }] : []),
      { href: "/admin/reports", label: "报表中心" },
    ] },
    { label: "客户与销售", items: operations ? [
      { href: "/admin/customers", label: "客户管理" }, { href: "/admin/demands", label: "需求管理" }, { href: "/admin/quotes", label: "报价管理" },
    ] : [] },
    { label: "商品与供应链", items: operations ? [
      { href: "/admin/products", label: "商品管理" }, { href: "/admin/categories", label: "分类管理" },
      { href: "/admin/skus", label: "规格管理" }, { href: "/admin/suppliers", label: "供应商管理" },
      { href: "/admin/offers", label: "供货方案" }, { href: "/admin/supply", label: "供货提醒" },
    ] : [] },
    { label: "交易与履约", items: [
      { href: "/admin/orders", label: "订单管理" }, { href: "/admin/procurement", label: "采购任务" },
      ...(operations ? [{ href: "/admin/deliveries", label: "交付管理" }] : []), { href: "/admin/support", label: "售后管理" },
    ] },
    { label: "财务管理", items: [
      ...(canViewPayments(role) ? [{ href: "/admin/payments", label: "支付管理" }, { href: "/admin/finance", label: "财务报表" },
        { href: "/admin/finance/orders", label: "订单财务" }, { href: "/admin/finance/reconciliation", label: "异常核查" }] : []),
      { href: "/admin/refunds", label: "退款管理" },
    ] },
    { label: "系统管理", items: canManageUsers(role) ? [{ href: "/admin/users", label: "账号管理" }] : [] },
  ].filter(({ items }) => items.length);
  return <div className="operations-workspace">
    <header className="operations-header"><div className="wrap operations-header-inner">
      <a href="#main-content" className="skip-link">跳到主要内容</a>
      <div className="operations-brand"><Brand /><span>运营中心</span></div>
      <div className="operations-session">
        <span className="admin-state" data-state="ACTIVE">当前角色 · {roleLabels[role]}</span>
        <Link href="/" className="header-action">返回商城</Link>
        <Link href="/account" className="header-action">个人中心</Link>
        <SignOut />
        <AdminMobileNavigation groups={groups} />
      </div>
    </div></header>
    <div className="wrap page-space admin-shell">
      <AdminDesktopNavigation groups={groups} />
      <main className="admin-main" id="main-content" tabIndex={-1}>{children}</main>
    </div>
  </div>;
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<CatalogLoading />}><Workspace>{children}</Workspace></Suspense>;
}
