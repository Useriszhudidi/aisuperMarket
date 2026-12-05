import { WorkInputs, WorkNotice } from "@/components/admin/work-filter";
import Link from "next/link";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { Pagination } from "@/components/market/pagination";
import { CatalogLoading, Search, StatePanel } from "@/components/market/ui";
import { orderDate, orderMoney } from "@/components/orders/details";
import { VerifyStatementForm } from "@/components/payments/actions";
import { requireStaff } from "@/lib/auth/viewer";
import { canVerifyManual, canViewPayments, manualChannel } from "@/server/payments/config";
import { listPaymentActivity, providerLabels } from "@/server/payments/read";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function PaymentAdmin({ searchParams }: Props) {
  const viewer = await requireStaff(canViewPayments);
  const query = await searchParams;
  const list = await listPaymentActivity(query);
  const orderId = typeof query.orderId === "string" ? query.orderId.slice(0, 100) : undefined;
  const views = [["events", "支付通知与核验"], ["attempts", "支付流水"], ["exceptions", "异常队列"]] as const;
  const href = (page: number) => {
    const params = new URLSearchParams({ ...list.filters, view: list.view, page: String(page) });
    if (list.q) params.set("q", list.q);
    return `/admin/payments?${params}`;
  };

  return <AdminShell title="支付管理">
    <nav className="market-categories" aria-label="支付管理视图">
      {views.map(([view, label]) => <Link key={view} href={`/admin/payments?view=${view}`}
        aria-current={view === list.view ? "page" : undefined}>{label}</Link>)}
    </nav>
    {manualChannel ? (canVerifyManual(viewer.role, viewer.id) && <details className="payment-review" open={Boolean(orderId) || undefined}>
      <summary className="text-link">正式商户人工核验</summary>
      <VerifyStatementForm orderId={orderId} merchantRef={manualChannel.merchantRef} />
    </details>) : <p className="field-hint">正式商户人工收款尚未启用。</p>}
    <WorkNotice filters={list.filters} path="/admin/payments" />
    <div className="admin-toolbar">
      <Search id="payment-search" action="/admin/payments" defaultValue={list.q} placeholder="搜索渠道流水号或订单号"
        extra={<><WorkInputs filters={list.filters} /><input type="hidden" name="view" value={list.view} /></>} />
    </div>
    <p className="admin-count">共 {list.total} 条记录</p>
    {list.rows.length ? <div className="admin-table-scroll" role="region" aria-label="支付记录" tabIndex={0}>
      <table className="admin-table">
        <thead><tr><th scope="col">渠道流水</th><th scope="col">订单号</th><th scope="col">金额</th>
          <th scope="col">核验结果</th><th scope="col">记录时间</th></tr></thead>
        <tbody>{list.rows.map((row) => <tr key={row.id}>
          <th scope="row">{row.externalRef ?? "待渠道分配"}<small>{providerLabels[row.provider] ?? row.provider}</small></th>
          <td>{row.orderId ? <Link className="text-link" href={`/admin/orders?id=${row.orderId}`}>{row.orderNumber}</Link> : row.orderNumber}</td>
          <td>{row.amountCents === null ? "未确认" : row.currencyCode === "CNY" ? `${orderMoney(row.amountCents)} CNY` : `${row.amountCents} 最小币值单位 ${row.currencyCode}`}
            {row.receiptRecorded && <small>已保留渠道入账记录</small>}</td>
          <td>{row.outcome}{row.reason && <small>{row.reason}</small>}{row.evidence && <small>{row.evidence}</small>}</td>
          <td>{orderDate(row.createdAt)}</td>
        </tr>)}</tbody>
      </table>
    </div> : <StatePanel title="暂无支付记录" description="渠道通知、账单核验结果或待核验流水会显示在对应列表。" />}
    <Pagination page={list.page} pages={list.pages} href={href} />
  </AdminShell>;
}

export default function PaymentPage(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><PaymentAdmin {...props} /></Suspense>;
}
