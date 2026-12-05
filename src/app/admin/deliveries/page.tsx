import { WorkInputs, WorkNotice } from "@/components/admin/work-filter";
import Link from "next/link";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { Pagination } from "@/components/market/pagination";
import { CatalogLoading, Search, StatePanel } from "@/components/market/ui";
import { orderDate } from "@/components/orders/details";
import { requireStaff } from "@/lib/auth/viewer";
import { deliveryKindLabels, deliveryStatusLabels } from "@/lib/fulfillment/labels";
import { listDeliveries } from "@/server/fulfillment/read";
import { canOperateFulfillment } from "@/server/fulfillment/transaction";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Deliveries({ searchParams }: Props) {
  await requireStaff(canOperateFulfillment);
  const list = await listDeliveries(await searchParams);
  const href = (page: number) => `/admin/deliveries?${new URLSearchParams({ ...list.filters, q: list.q, status: list.status ?? "", page: String(page) })}`;
  return <AdminShell title="交付管理">
    <WorkNotice filters={list.filters} path="/admin/deliveries" />
    <div className="admin-toolbar">
      <Search id="delivery-search" action="/admin/deliveries" defaultValue={list.q} placeholder="搜索订单号或商品"
        extra={<><WorkInputs filters={list.filters} /><select className="admin-status-filter" name="status" aria-label="交付状态" defaultValue={list.status}>
          <option value="">全部状态</option>
          {Object.entries(deliveryStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></>} />
    </div>
    <p className="admin-count">共 {list.total} 项交付</p>
    {list.rows.length ? <div className="admin-table-scroll" role="region" aria-label="交付列表" tabIndex={0}>
      <table className="admin-table">
        <thead><tr><th scope="col">订单与规格</th><th scope="col">交付类型</th><th scope="col">状态</th><th scope="col">履约确认</th><th scope="col">预计交付时间</th></tr></thead>
        <tbody>{list.rows.map((row) => <tr key={row.id}>
          <th scope="row"><Link className="text-link" href={`/admin/deliveries/${row.id}`}>{row.number}</Link>
            <small>{row.item?.productName} · {row.item?.skuName}</small></th>
          <td>{row.item && deliveryKindLabels[row.item.deliveryKind]}</td>
          <td>{deliveryStatusLabels[row.delivery?.status ?? "PENDING"]}</td>
          <td>{row.procurement?.purchasedAt ? orderDate(row.procurement.purchasedAt) : "—"}
            {row.payments[0]?.provider === "mock" && <small>开发模拟</small>}</td>
          <td>{row.procurement?.attempts[0]?.eta ? orderDate(row.procurement.attempts[0].eta) : "未登记"}</td>
        </tr>)}</tbody>
      </table>
    </div> : <StatePanel title="暂无交付记录" description="已确认采购或自有履约的订单会在这里显示。" />}
    <Pagination page={list.page} pages={list.pages} href={href} />
  </AdminShell>;
}

export default function Page(props: Props) { return <Suspense fallback={<CatalogLoading />}><Deliveries {...props} /></Suspense>; }
