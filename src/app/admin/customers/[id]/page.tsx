import { Suspense } from "react";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/admin/shell";
import { CustomerFollowupForm } from "@/components/admin/customer-form";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { orderDate } from "@/components/orders/details";
import { canManageCatalog } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/viewer";
import { orderReference } from "@/lib/orders/validation";
import { demandStatuses } from "@/lib/demands/labels";
import { ticketLabels } from "@/lib/aftercare/labels";
import { customerDetail, customerOwners } from "@/server/operations/customers";

async function Content({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireStaff(canManageCatalog);
  const id = orderReference.safeParse((await params).id);
  if (!id.success) notFound();
  const customer = await customerDetail(viewer.role, id.data);
  if (!customer) notFound();
  const profile = customer.customerOperations;
  const owners = viewer.role === "ADMIN" ? await customerOwners(viewer.role) : undefined;
  const nextTime = profile?.nextFollowupAt && new Date(+profile.nextFollowupAt + 28_800_000).toISOString().slice(0, 16);
  return <AdminShell title="客户详情"><div className="fulfillment-stack">
    <TextLink href="/admin/customers">返回客户管理</TextLink>
    <section className="form-panel"><h2>{customer.name}</h2>
      <dl className="summary-list">
        <div><dt>账号邮箱</dt><dd>{customer.emailLabel}{customer.isDemo && " · 开发演示"}</dd></div>
        <div><dt>负责人</dt><dd>{profile?.owner.name ?? "待分配"}</dd></div>
        <div><dt>用途</dt><dd>{profile?.purpose === "BUSINESS" ? "企业" : profile?.purpose === "PERSONAL" ? "个人" : "未确认"}</dd></div>
        <div><dt>下次跟进</dt><dd>{profile?.nextFollowupAt ? orderDate(profile.nextFollowupAt) : "未安排"}</dd></div>
      </dl>
    </section>
    <section className="form-panel"><h2>运营跟进</h2>
      {(!profile || profile.ownerId === viewer.id || viewer.role === "ADMIN") && <CustomerFollowupForm customerId={customer.id}
        purpose={profile?.purpose} nextTime={nextTime ?? undefined} ownerId={profile?.ownerId} owners={owners} />}
      {profile?.followups.length ? <ol className="fulfillment-timeline">{profile.followups.map((entry) => <li key={entry.id}>
        <strong>{entry.actor.name}</strong><p>{orderDate(entry.createdAt)}</p><p className="aftercare-thread">{entry.note}</p>
      </li>)}</ol> : <p className="field-hint">暂无跟进记录。</p>}
    </section>
    <section className="form-panel"><h2>最近需求</h2>
      {customer.guideDemands.length ? <ul className="fulfillment-timeline">{customer.guideDemands.map((row) => <li key={row.id}>
        <TextLink href={`/admin/demands/${row.id}`}>{row.description.slice(0, 64)}</TextLink><p>{demandStatuses[row.status]} · {orderDate(row.updatedAt)}</p>
      </li>)}</ul> : <p>暂无关联需求。</p>}
    </section>
    <section className="form-panel"><h2>最近订单</h2>
      {customer.orders.length ? <ul className="fulfillment-timeline">{customer.orders.map((row) => <li key={row.id}>
        <TextLink href={`/admin/orders?id=${row.id}`}>{row.number}</TextLink>
        <p>{row.payments[0]?.provider === "mock" ? "开发模拟付款" : row.payments.length ? "已付款" : row.status === "CANCELLED" ? "已取消" : "暂无实收"}
          {" · "}{orderDate(row.payments[0]?.verifiedAt ?? row.createdAt)}</p>
      </li>)}</ul> : <p>暂无订单。</p>}
    </section>
    <section className="form-panel"><h2>最近售后</h2>
      {customer.supportTickets.length ? <ul className="fulfillment-timeline">{customer.supportTickets.map((row) => <li key={row.id}>
        <TextLink href={`/admin/support/${row.id}`}>{row.subject}</TextLink><p>{ticketLabels[row.status]} · {orderDate(row.updatedAt)}</p>
      </li>)}</ul> : <p>暂无售后。</p>}
    </section>
  </div></AdminShell>;
}

export default function Page(props: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<CatalogLoading detail />}><Content {...props} /></Suspense>;
}
