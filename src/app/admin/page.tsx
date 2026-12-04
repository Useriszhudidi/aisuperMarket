import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, StatePanel } from "@/components/market/ui";
import { db } from "@/lib/db";
import { canManageCatalog } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/viewer";
import { titles } from "@/server/admin/read";
import { isResource } from "@/server/admin/validation";

export const metadata: Metadata = { title: "运营后台" };
const date = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short" });
const actions: Record<string, string> = { CREATE: "新增", UPDATE: "更新", ARCHIVE: "归档", BOOTSTRAP: "初始化", CANCEL: "取消", VERIFY_PAYMENT: "付款核验" };

async function Dashboard() {
  const viewer = await requireStaff();
  if (!canManageCatalog(viewer.role)) {
    return <AdminShell role={viewer.role} title="工作台">
      <StatePanel icon="info" title="财务工作台" description="可查看订单、核验记录及待处理任务。" />
    </AdminShell>;
  }
  const [products, categories, suppliers, updates] = await Promise.all([
    db.product.count({ where: { status: "ACTIVE" } }),
    db.category.count({ where: { status: "ACTIVE" } }),
    db.supplier.count({ where: { status: "ACTIVE" } }),
    db.auditLog.findMany({ where: viewer.role === "ADMIN" ? undefined : { entity: { not: "users" } },
      orderBy: { createdAt: "desc" }, take: 8, select: { id: true, action: true, entity: true, createdAt: true } }),
  ]);
  return <AdminShell role={viewer.role} title="工作台">
    <div className="admin-metrics">
      <Link href="/admin/products"><span>上架商品</span><strong>{products}</strong></Link>
      <Link href="/admin/categories"><span>可用分类</span><strong>{categories}</strong></Link>
      <Link href="/admin/suppliers"><span>在用供应商</span><strong>{suppliers}</strong></Link>
    </div>
    <section className="form-panel admin-recent">
      <h2>近期操作</h2>
      {updates.length ? <ul>{updates.map((item) => <li key={item.id}>
        <span>{actions[item.action]} · {item.entity === "orders" ? "订单" : item.entity === "payments" ? "支付" : isResource(item.entity) ? titles[item.entity] : "记录"}</span>
        <time dateTime={item.createdAt.toISOString()}>{date.format(item.createdAt)}</time>
      </li>)}</ul> : <p className="field-hint">暂无操作记录。</p>}
    </section>
  </AdminShell>;
}

export default function AdminPage() {
  return <Suspense fallback={<CatalogLoading />}><Dashboard /></Suspense>;
}
