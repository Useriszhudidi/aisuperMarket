import Link from "next/link";
import type { ReactNode } from "react";
import type { Role } from "@prisma/client";
import { Icon } from "@/components/market/icon";
import { canManageCatalog, canManageUsers, roleLabels } from "@/lib/auth/permissions";
import { canOperateFulfillment } from "@/server/fulfillment/transaction";
import { canViewPayments } from "@/server/payments/config";
import { titles } from "@/server/admin/read";
import { resources, type Resource } from "@/server/admin/validation";

export function AdminShell({ role, current, title, children }: {
  role: Role; current?: Resource | "orders" | "payments" | "procurement" | "deliveries" | "support" | "refunds" | "demands" | "quotes"; title: string; children: ReactNode;
}) {
  return <div className="wrap page-space admin-shell">
    <aside className="admin-sidebar">
      <p className="eyebrow"><Icon name="briefcase" size={17} />运营后台</p>
      <nav aria-label="后台导航">
        <Link href="/admin" aria-current={!current ? "page" : undefined}>工作台</Link>
        {canManageCatalog(role) && <>
          <Link href="/admin/demands" aria-current={current === "demands" ? "page" : undefined}>需求管理</Link>
          <Link href="/admin/quotes" aria-current={current === "quotes" ? "page" : undefined}>报价管理</Link>
        </>}
        <Link href="/admin/orders" aria-current={current === "orders" ? "page" : undefined}>订单管理</Link>
        {canViewPayments(role) && <Link href="/admin/payments" aria-current={current === "payments" ? "page" : undefined}>支付管理</Link>}
        <Link href="/admin/procurement" aria-current={current === "procurement" ? "page" : undefined}>采购任务</Link>
        {canOperateFulfillment(role) && <Link href="/admin/deliveries" aria-current={current === "deliveries" ? "page" : undefined}>交付管理</Link>}
        <Link href="/admin/support" aria-current={current === "support" ? "page" : undefined}>售后管理</Link>
        <Link href="/admin/refunds" aria-current={current === "refunds" ? "page" : undefined}>退款管理</Link>
        {resources.filter((resource) => resource === "users" ? canManageUsers(role) : canManageCatalog(role))
          .map((resource) => <Link key={resource} href={`/admin/${resource}`} aria-current={current === resource ? "page" : undefined}>{titles[resource]}</Link>)}
        <Link href="/account">个人中心</Link>
      </nav>
      <p className="field-hint">当前角色 · {roleLabels[role]}</p>
    </aside>
    <div className="admin-main">
      <header className="page-heading"><h1>{title}</h1></header>
      {children}
    </div>
  </div>;
}
