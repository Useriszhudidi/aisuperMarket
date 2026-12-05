import { WorkInputs, WorkNotice } from "@/components/admin/work-filter";
import Link from "next/link";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { Pagination } from "@/components/market/pagination";
import { CatalogLoading, Search, StatePanel } from "@/components/market/ui";
import { orderDate, orderMoney } from "@/components/orders/details";
import { requireStaff } from "@/lib/auth/viewer";
import { holdReasonLabels, procurementStatusLabels } from "@/lib/fulfillment/labels";
import { listProcurement } from "@/server/fulfillment/read";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function ProcurementAdmin({ searchParams }: Props) {
  await requireStaff();
  const list = await listProcurement(await searchParams);
  const href = (page: number) => `/admin/procurement?${new URLSearchParams({ ...list.filters, q: list.q, status: list.status ?? "", page: String(page) })}`;

  return <AdminShell title="采购任务">
    <p className="field-hint">仅显示已核验付款的订单。待核查任务暂停执行。</p>
    <WorkNotice filters={list.filters} path="/admin/procurement" />
    <div className="admin-toolbar">
      <Search id="procurement-search" action="/admin/procurement" defaultValue={list.q} placeholder="搜索订单号或商品"
        extra={<><WorkInputs filters={list.filters} /><select className="admin-status-filter" name="status" aria-label="采购状态" defaultValue={list.status}>
          <option value="">全部状态</option>
          {(["PENDING", "ON_HOLD", "PROCESSING", "PURCHASED", "FAILED"] as const).map((status) =>
            <option key={status} value={status}>{procurementStatusLabels[status]}</option>)}
        </select></>} />
    </div>
    <p className="admin-count">共 {list.total} 项任务</p>
    {list.rows.length ? <div className="admin-table-scroll" role="region" aria-label="采购任务" tabIndex={0}>
      <table className="admin-table">
        <thead><tr><th scope="col">订单与规格</th><th scope="col">供货方案</th><th scope="col">任务状态</th><th scope="col">实际支出</th><th scope="col">款项核验时间</th></tr></thead>
        <tbody>{list.rows.map((row) => <tr key={row.id}>
          <th scope="row"><Link className="text-link" href={`/admin/procurement/${row.id}`}>{row.order.number}</Link>
            <small>{row.order.item?.productName} · {row.order.item?.skuName}</small></th>
          <td>{row.supplierOffer.supplier.name}<small>{row.supplierOffer.label}</small></td>
          <td><span className="admin-state" data-state={row.status === "ON_HOLD" || (row.attempts[0]?.status === "UNKNOWN" || row.spends.length > 0) ? "PAUSED" : "ACTIVE"}>
            {(row.attempts[0]?.status === "UNKNOWN" || row.spends.length > 0) ? "待核查" : procurementStatusLabels[row.status]}</span>
            {row.holdReason && <small>{holdReasonLabels[row.holdReason]}</small>}
            {row.attempts[0] && <small>{row.attempts[0].operator.name}</small>}</td>
          <td>{row.actualCostCents !== null ? orderMoney(row.actualCostCents) : "—"}</td>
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
