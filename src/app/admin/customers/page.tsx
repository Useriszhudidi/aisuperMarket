import Link from "next/link";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { Pagination } from "@/components/market/pagination";
import { CatalogLoading, Search, StatePanel, TextLink } from "@/components/market/ui";
import { orderDate } from "@/components/orders/details";
import { canManageCatalog } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/viewer";
import { env } from "@/lib/env";
import { listCustomers } from "@/server/operations/customers";
import type { OpsQuery } from "@/server/operations/filters";

async function Content({ searchParams }: { searchParams: Promise<OpsQuery> }) {
  const viewer = await requireStaff(canManageCatalog);
  const result = await listCustomers(viewer.role, await searchParams);
  const href = (page: number) => `/admin/customers?${new URLSearchParams({ q: result.q, page: String(page), scope: result.scope })}`;
  return <AdminShell title="客户管理">
    <div className="fulfillment-stack">
      <TextLink href="/admin/demands?work=unboundLeads">查看未关联账号的线索</TextLink>
      <div className="admin-toolbar"><Search action="/admin/customers" id="customer-search" label="搜索客户" defaultValue={result.q}
        placeholder="搜索姓名或账号标识" extra={env.NODE_ENV !== "production" && <select name="scope" aria-label="客户数据范围"
          className="admin-status-filter" defaultValue={result.scope}>
          <option value="LIVE">经营客户</option><option value="DEMO">开发演示</option>
        </select>} /></div>
      <p className="admin-count">共 {result.total} 位客户</p>
      {result.rows.length ? <div className="admin-table-scroll" role="region" aria-label="客户列表" tabIndex={0}>
        <table className="admin-table"><thead><tr><th scope="col">客户</th><th scope="col">用途与负责人</th><th scope="col">需求 / 报价 / 已付款单</th>
          <th scope="col">最近已付款订单</th><th scope="col">最近跟进</th><th scope="col">下次跟进</th></tr></thead>
          <tbody>{result.rows.map((row) => {
            const profile = row.customerOperations;
            const latest = row.orders[0];
            return <tr key={row.id}><th scope="row"><Link className="text-link" href={`/admin/customers/${row.id}`}>{row.name}</Link>
              <small>{row.emailLabel}{row.isDemo && " · 开发演示"}</small></th>
              <td>{profile?.purpose === "BUSINESS" ? "企业" : profile?.purpose === "PERSONAL" ? "个人" : "未确认"}
                <small>{profile?.owner.name ?? "待分配"}</small></td>
              <td>{row._count.guideDemands} / {row.quoteCount} / {row._count.orders}</td>
              <td>{latest?.payments[0]?.verifiedAt ? <TextLink href={`/admin/orders?id=${latest.id}`}>{orderDate(latest.payments[0].verifiedAt)}</TextLink> : "—"}</td>
              <td>{profile?.followups[0] ? orderDate(profile.followups[0].createdAt) : "—"}</td>
              <td>{profile?.nextFollowupAt ? orderDate(profile.nextFollowupAt) : "—"}</td></tr>;
          })}</tbody>
        </table>
      </div> : <StatePanel title="暂无客户" description="客户账号创建后会出现在此处。" />}
      <Pagination page={result.page} pages={result.pages} href={href} />
    </div>
  </AdminShell>;
}

export default function Page(props: { searchParams: Promise<OpsQuery> }) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
