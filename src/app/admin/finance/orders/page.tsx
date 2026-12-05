import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { Pagination } from "@/components/market/pagination";
import { orderDate } from "@/components/orders/details";
import { ExportButton, InvalidReport, ReportFilters, ReportMeta, ReportTable, displayMoney, reportParams, valueOrDash } from "@/components/reporting/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { reportWindow, type ReportQuery } from "@/lib/reporting/period";
import { canViewPayments } from "@/server/payments/config";
import { financeOrders } from "@/server/reporting/finance";

async function Content({ searchParams }: { searchParams: Promise<ReportQuery> }) {
  const viewer = await requireStaff(canViewPayments);
  const path = "/admin/finance/orders";
  const query = await searchParams;
  if (!reportWindow(query, "order")) return <AdminShell title="订单财务"><InvalidReport path={path} query={query} /></AdminShell>;
  const list = await financeOrders(viewer.role, query);
  const complete = (row: typeof list.rows[number]) => row.purchased && (row.spent || row.self) && row.fee && row.sales !== null
    ? row.sales - (row.refunds ?? BigInt(0)) - ((row.cost ?? BigInt(0)) - (row.recovery ?? BigInt(0))) - ((row.charged ?? BigInt(0)) - (row.feeRecovery ?? BigInt(0))) : null;
  return <AdminShell title="订单财务">
    <ReportFilters path={path} range={list.range}>
      <label className="field"><span>订单号</span><input name="q" type="search" maxLength={70} defaultValue={list.q} /></label>
      <label className="field"><span>付款状态</span><select name="state" defaultValue={list.state}>
        <option value="">全部订单</option><option value="paid">可信已收款</option><option value="unpaid">待付款</option>
      </select></label>
    </ReportFilters>
    <ReportMeta range={list.range} />
    <div className="order-actions"><TextLink href={`/admin/finance?${reportParams(list.range)}`}>返回财务报表</TextLink>
      <ExportButton dataset="orders" range={list.range} extra={{ q: list.q, state: list.state }} label="导出订单财务 CSV" /></div>
    <p className="admin-count">共 {list.total} 笔订单</p>
    <ReportTable label="订单财务" captions={["订单 / 下单时间", "订单金额", "有效收款 / 退款", "采购支出 / 追回", "手续费 / 追回", "交易贡献结余"]}
      rows={list.rows.map((row) => ({
        id: row.id, cells: [
          <div key="order"><TextLink href={`/admin/orders?id=${row.id}`}>{row.number}</TextLink><small>{orderDate(row.placed)}</small></div>,
          displayMoney(row.cents), `${valueOrDash(row.sales)} / ${valueOrDash(row.refunds)}`,
          `${row.self && row.cost === null ? "自有履约" : valueOrDash(row.cost)} / ${valueOrDash(row.recovery)}`,
          `${valueOrDash(row.charged)} / ${valueOrDash(row.feeRecovery)}`,
          complete(row) === null ? (row.sales === null ? "未核验付款" : !row.purchased ? "采购待确认" : "统计不完整") : valueOrDash(complete(row)),
        ],
      }))} />
    <Pagination page={list.page} pages={list.pages} href={(page) => `${path}?${reportParams(list.range, { q: list.q, state: list.state, page: String(page) })}`} />
  </AdminShell>;
}
export default function Page(props: { searchParams: Promise<ReportQuery> }) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
