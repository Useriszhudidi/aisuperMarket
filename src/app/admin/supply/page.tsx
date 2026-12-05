import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { Pagination } from "@/components/market/pagination";
import { CatalogLoading, Search, StatePanel, TextLink } from "@/components/market/ui";
import { orderDate } from "@/components/orders/details";
import { canManageCatalog } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/viewer";
import { env } from "@/lib/env";
import { statusLabels } from "@/server/admin/read";
import { listSupply, supplyModes } from "@/server/operations/supply";
import type { OpsQuery } from "@/server/operations/filters";

async function Content({ searchParams }: { searchParams: Promise<OpsQuery> }) {
  await requireStaff(canManageCatalog);
  const result = await listSupply(await searchParams);
  const href = (page: number) => `/admin/supply?${new URLSearchParams({
    q: result.q, page: String(page), state: result.mode, days: String(result.days), scope: result.scope,
  })}`;
  return <AdminShell title="供货提醒"><div className="fulfillment-stack">
    <p className="field-hint">到期按供货有效期计算。正式销售仍以实时授权、供货和毛利校验为准。</p>
    <div className="admin-toolbar"><Search action="/admin/supply" id="supply-search" label="搜索供货提醒" defaultValue={result.q}
      placeholder="搜索方案、供应商或规格" extra={<>
        <select name="state" className="admin-status-filter" aria-label="提醒类型" defaultValue={result.mode}>
          {Object.entries(supplyModes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select name="days" className="admin-status-filter" aria-label="到期范围" defaultValue={result.days}>
          {[7, 14, 30].map((days) => <option key={days} value={days}>{days} 天</option>)}
        </select>
        {env.NODE_ENV !== "production" && <select name="scope" className="admin-status-filter" aria-label="供货数据范围" defaultValue={result.scope}>
          <option value="LIVE">经营数据</option><option value="DEMO">开发演示</option>
        </select>}
      </>} /></div>
    <p className="admin-count">共 {result.total} 项供货提醒</p>
    {result.rows.length ? <div className="admin-table-scroll" role="region" aria-label="供货提醒列表" tabIndex={0}>
      <table className="admin-table"><thead><tr><th scope="col">供货方案</th><th scope="col">授权</th>
        <th scope="col">供货状态</th><th scope="col">起始时间</th><th scope="col">到期时间</th></tr></thead>
        <tbody>{result.rows.map((row) => <tr key={row.id}><th scope="row">
          <TextLink href={`/admin/offers/edit?id=${row.id}`}>{row.label}</TextLink>
          <small>{row.supplier.name} · {row.sku.product.name} · {row.sku.name}
            {(row.supplier.isDemo || row.sku.product.isDemo || row.sku.product.category.isDemo) && " · 开发演示"}</small></th>
          <td>规格 {statusLabels[row.sku.authorization]}<small>供货 {statusLabels[row.authorization]}</small></td>
          <td>{statusLabels[row.status]}</td><td>{row.validFrom ? orderDate(row.validFrom) : "未确认"}</td>
          <td>{row.validUntil ? orderDate(row.validUntil) : "未确认"}</td></tr>)}</tbody>
      </table>
    </div> : <StatePanel title="暂无供货提醒" description="符合当前提醒类型和期限的供货方案会出现在此处。" />}
    <Pagination page={result.page} pages={result.pages} href={href} />
  </div></AdminShell>;
}

export default function Page(props: { searchParams: Promise<OpsQuery> }) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
