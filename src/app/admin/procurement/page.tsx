import Link from "next/link";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { Pagination } from "@/components/market/pagination";
import { CatalogLoading, Search, StatePanel } from "@/components/market/ui";
import { orderDate } from "@/components/orders/details";
import { requireStaff } from "@/lib/auth/viewer";
import { holdReasonLabels, listProcurement, procurementStatusLabels } from "@/server/payments/read";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function ProcurementAdmin({ searchParams }: Props) {
  const viewer = await requireStaff();
  const list = await listProcurement(await searchParams);
  const href = (page: number) => `/admin/procurement?${new URLSearchParams({ q: list.q, status: list.status, page: String(page) })}`;

  return <AdminShell role={viewer.role} current="procurement" title="采购任务">
    <p className="field-hint">仅查询已核验付款产生的任务。待核查任务暂停执行。</p>
    <div className="admin-toolbar">
      <Search id="procurement-search" action="/admin/procurement" defaultValue={list.q} placeholder="搜索订单号或商品"
        extra={<select className="admin-status-filter" name="status" aria-label="采购状态" defaultValue={list.status}>
          <option value="">全部待处理</option><option value="PENDING">待采购</option><option value="ON_HOLD">待核查</option>
        </select>} />
    </div>
    <p className="admin-count">共 {list.total} 项任务</p>
    {list.rows.length ? <div className="admin-table-scroll" role="region" aria-label="采购任务" tabIndex={0}>
      <table className="admin-table">
        <thead><tr><th scope="col">订单与规格</th><th scope="col">原供货方案</th><th scope="col">任务状态</th><th scope="col">款项核验时间</th></tr></thead>
        <tbody>{list.rows.map((row) => <tr key={row.id}>
          <th scope="row"><Link className="text-link" href={`/admin/orders?id=${row.order.id}`}>{row.order.number}</Link>
            <small>{row.order.item?.productName} · {row.order.item?.skuName}</small></th>
          <td>{row.order.item?.supplierName}<small>{row.order.item?.supplierOfferLabel}</small></td>
          <td><span className="admin-state" data-state={row.status === "ON_HOLD" ? "PAUSED" : "ACTIVE"}>{procurementStatusLabels[row.status]}</span>
            {row.holdReason && <small>{holdReasonLabels[row.holdReason]}</small>}</td>
          <td>{row.payment.verifiedAt ? orderDate(row.payment.verifiedAt) : "—"}{row.payment.provider === "mock" && <small>开发模拟</small>}</td>
        </tr>)}</tbody>
      </table>
    </div> : <StatePanel title="暂无待处理采购任务" description="款项核验通过后，任务会在这里显示。" />}
    <Pagination page={list.page} pages={list.pages} href={href} />
  </AdminShell>;
}

export default function ProcurementPage(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><ProcurementAdmin {...props} /></Suspense>;
}
