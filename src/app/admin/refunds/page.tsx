import { WorkInputs, WorkNotice } from "@/components/admin/work-filter";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { AbnormalReviewForm } from "@/components/aftercare/forms";
import { Pagination } from "@/components/market/pagination";
import { CatalogLoading, PreviewNote, Search, StatePanel } from "@/components/market/ui";
import { orderDate, orderMoney } from "@/components/orders/details";
import { refundLabels, refundReasonLabels } from "@/lib/aftercare/labels";
import { requireStaff } from "@/lib/auth/viewer";
import { listAbnormalReceipts, listRefunds } from "@/server/aftercare/read";
import { canReadSupport } from "@/server/aftercare/support";
import { canManageFunds, canViewPayments } from "@/server/payments/config";
import { paymentExceptionLabels } from "@/server/payments/read";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function AbnormalReceipts({ query, writable }: { query: Awaited<Props["searchParams"]>; writable: boolean }) {
  const result = await listAbnormalReceipts(query);
  const href = (page: number) => `/admin/refunds?${new URLSearchParams({ view: "exceptions", q: result.q, page: String(page) })}`;
  return <div className="fulfillment-stack">
    <PreviewNote>异常实收按原流水独立核查。退款工作台不会将这些款项计入订单整单退款。</PreviewNote>
    <Search id="abnormal-search" action="/admin/refunds" defaultValue={result.q} placeholder="搜索实收流水或订单号"
      extra={<input type="hidden" name="view" value="exceptions" />} />
    <p className="admin-count">共 {result.total} 笔异常实收</p>
    {result.rows.length ? result.rows.map((row) => <section key={row.id} className="form-panel">
      <h2>{row.externalRef}</h2>
      <dl className="summary-list">
        <div><dt>关联单号</dt><dd>{row.firstEvent.orderNumber}</dd></div>
        <div><dt>实收金额</dt><dd>{row.currencyCode === "CNY" ? `${orderMoney(row.amountCents)} CNY` : `${row.amountCents} 最小单位 · ${row.currencyCode}`}</dd></div>
        <div><dt>到账时间</dt><dd>{orderDate(row.receivedAt)}</dd></div>
        <div><dt>状态</dt><dd>待人工核查{row.provider === "mock" && " · 开发模拟"}</dd></div>
        {row.firstEvent.exception && <div><dt>原因</dt><dd>{paymentExceptionLabels[row.firstEvent.exception.reason]}</dd></div>}
      </dl>
      {row.reviews.length > 0 && <ol className="fulfillment-timeline">{row.reviews.map((entry) => <li key={entry.id}>
        <p>{orderDate(entry.createdAt)} · {entry.evidenceRef}</p><p className="aftercare-thread">{entry.note}</p>
      </li>)}</ol>}
      {writable && <details className="aftercare-details"><summary>登记核查进度</summary><AbnormalReviewForm id={row.id} requestKey={randomUUID()} /></details>}
    </section>) : <StatePanel title="暂无异常实收" description="渠道证实到账的异常流水会显示在这里。" />}
    <Pagination page={result.page} pages={result.pages} href={href} />
  </div>;
}

async function Content({ searchParams }: Props) {
  const viewer = await requireStaff(canReadSupport);
  const query = await searchParams;
  const viewExceptions = query.view === "exceptions" && canViewPayments(viewer.role);
  const result = viewExceptions ? null : await listRefunds(query);
  const href = (page: number) => `/admin/refunds?${new URLSearchParams({ ...result?.filters, q: result?.q ?? "", status: result?.status ?? "", page: String(page) })}`;
  return <AdminShell title="退款管理">
    {canViewPayments(viewer.role) && <nav className="market-categories" aria-label="退款管理视图">
      <Link href="/admin/refunds" aria-current={!viewExceptions ? "page" : undefined}>整单退款</Link>
      <Link href="/admin/refunds?view=exceptions" aria-current={viewExceptions ? "page" : undefined}>异常实收</Link>
    </nav>}
    {viewExceptions ? <AbnormalReceipts query={query} writable={canManageFunds(viewer.role, viewer.id)} /> : result && <div className="fulfillment-stack">
      <WorkNotice filters={result.filters} path="/admin/refunds" />
      <div className="admin-toolbar"><Search id="refund-search" action="/admin/refunds" defaultValue={result.q} placeholder="搜索订单号或关联工单"
        extra={<><WorkInputs filters={result.filters} /><select name="status" aria-label="退款状态" className="admin-status-filter" defaultValue={result.status ?? ""}>
          <option value="">全部状态</option>
          {Object.entries(refundLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></>} /></div>
      <p className="admin-count">共 {result.total} 笔申请</p>
      {result.rows.length ? <div className="admin-table-scroll" tabIndex={0} role="region" aria-label="整单退款">
        <table className="admin-table"><thead><tr><th scope="col">订单</th><th scope="col">申请原因</th><th scope="col">整单金额</th>
          <th scope="col">处理状态</th><th scope="col">申请时间</th></tr></thead>
          <tbody>{result.rows.map((row) => <tr key={row.id}>
            <th scope="row"><Link className="text-link" href={`/admin/refunds/${row.id}`}>{row.order.number}</Link>
              <small>{row.order.item?.productName}</small></th>
            <td>{refundReasonLabels[row.reason] ?? "其他"}</td>
            <td>{row.amountCents === null ? "待核查" : orderMoney(row.amountCents)}{row.simulated && <small>开发模拟</small>}</td>
            <td>{refundLabels[row.status]}{row.order.procurement?.status === "PROCESSING" && <small>采购结果待核查</small>}</td>
            <td>{orderDate(row.createdAt)}</td>
          </tr>)}</tbody>
        </table>
      </div> : <StatePanel title="暂无整单退款" description="已提交的整单退款申请会显示在这里。" />}
      <Pagination page={result.page} pages={result.pages} href={href} />
    </div>}
  </AdminShell>;
}

export default function Page(props: Props) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
