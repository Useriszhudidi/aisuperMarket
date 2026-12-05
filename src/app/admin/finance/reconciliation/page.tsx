import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { Pagination } from "@/components/market/pagination";
import { orderDate } from "@/components/orders/details";
import { InvalidReport, ReportFilters, ReportMeta, ReportTable, reportParams } from "@/components/reporting/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { reportWindow, type ReportQuery } from "@/lib/reporting/period";
import { canViewPayments } from "@/server/payments/config";
import { reconciliationLabels, reconciliationReport } from "@/server/reporting/reconciliation";

async function Content({ searchParams }: { searchParams: Promise<ReportQuery> }) {
  const viewer = await requireStaff(canViewPayments);
  const path = "/admin/finance/reconciliation";
  const query = await searchParams;
  if (!reportWindow(query, "order")) return <AdminShell title="财务核查"><InvalidReport path={path} query={query} /></AdminShell>;
  const report = await reconciliationReport(viewer.role, query);
  return <AdminShell title="财务核查">
    <ReportFilters path={path} range={report.range} basis={false}>
      <label className="field"><span>异常类型</span><select name="kind" defaultValue={report.kind}>
        <option value="">全部类型</option>{Object.entries(reconciliationLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label className="field"><span>核查状态</span><select name="state" defaultValue={report.pending ? "pending" : "all"}>
        <option value="pending">待处理及已登记核查</option><option value="all">全部状态</option>
      </select></label>
    </ReportFilters>
    <ReportMeta range={report.range} basis="异常记录日期与订单缺项" />
    <p className="field-hint">缺失成本和手续费按所选下单批次核查。异常资金与订单的实际处理沿用原业务记录和权限。</p>
    <p className="admin-count">共 {report.total} 项</p>
    <ReportTable label="财务核查队列" captions={["异常", "订单", "记录时间", "核查状态", "来源"]}
      rows={report.rows.map((row) => ({ id: row.code + row.id, cells: [
        reconciliationLabels[row.code] ?? row.code, row.number ?? "未关联", row.at ? orderDate(row.at) : "未确认",
        row.state, <TextLink key="source" href={row.href}>查看关联记录</TextLink>,
      ] }))} />
    <Pagination page={report.page} pages={report.pages} href={(page) => `${path}?${reportParams(report.range, {
      kind: report.kind, state: report.pending ? "pending" : "all", page: String(page),
    })}`} />
  </AdminShell>;
}
export default function Page(props: { searchParams: Promise<ReportQuery> }) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
