import Link from "next/link";
import { BillReviewForm } from "@/components/aftercare/forms";
import { env } from "@/lib/env";
import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { Pagination } from "@/components/market/pagination";
import { orderDate } from "@/components/orders/details";
import { InvalidReport, ReportFilters, ReportMeta, ReportTable, reportParams } from "@/components/reporting/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { reportWindow, type ReportQuery } from "@/lib/reporting/period";
import { canManageFunds, canViewPayments } from "@/server/payments/config";
import { billDashboard, billDifferenceLabels } from "@/server/payments/wechat/reconciliation";
import { billKinds } from "@/server/payments/wechat/bill-format";
import { reconciliationLabels, reconciliationReport } from "@/server/reporting/reconciliation";

async function Content({ searchParams }: { searchParams: Promise<ReportQuery> }) {
  const viewer = await requireStaff(canViewPayments);
  const path = "/admin/finance/reconciliation";
  const query = await searchParams;
  if (query.view === "wechat") return <BillContent query={query} writable={canManageFunds(viewer.role, viewer.id)} role={viewer.role} />;
  if (!reportWindow(query, "order")) return <AdminShell title="财务核查"><InvalidReport path={path} query={query} /></AdminShell>;
  const report = await reconciliationReport(viewer.role, query);
  return <AdminShell title="财务核查">
    <TextLink href={`${path}?view=wechat`}>微信渠道账单</TextLink>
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
async function BillContent({ query, role, writable }: { query: ReportQuery; role: Awaited<ReturnType<typeof requireStaff>>["role"]; writable: boolean }) {
  const report = await billDashboard(role, { date: query.date, kind: query.bill, code: query.kind, page: query.page, scope: query.scope });
  const base = "/admin/finance/reconciliation";
  const labels = { TRADE: "交易账单", BASIC: "基本账户", OPERATION: "运营账户", FEES: "手续费账户" };
  return <AdminShell title="微信渠道账单">
    <TextLink href={base}>返回财务核查</TextLink>
    <p className="field-hint">{report.isolated ? "隔离验收 · 无真实资金交易。" : "正式渠道证据。账单差异只读，核查记录保留审计。"}</p>
    <form action={base} className="report-filters">
      <input type="hidden" name="view" value="wechat" />
      <label className="field"><span>账单日期（北京时间）</span><input type="date" name="date" defaultValue={report.date} required /></label>
      <label className="field"><span>账单类型</span><select name="bill" defaultValue={report.kind}>{billKinds.map((kind) => <option key={kind} value={kind}>{labels[kind]}</option>)}</select></label>
      <label className="field"><span>差异类型</span><select name="kind" defaultValue={report.filter}><option value="">全部待核查差异</option>
        {Object.entries(billDifferenceLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {env.NODE_ENV !== "production" && <label className="field"><span>资金范围</span><select name="scope" defaultValue={report.isolated ? "DEMO" : "LIVE"}>
        <option value="LIVE">正式</option><option value="DEMO">隔离验收</option></select></label>}
      <button className="button button-secondary">筛选账单</button>
    </form>
    <section className="form-panel">
      <h2>账单版本</h2>
      {report.bills.length ? <ul>{report.bills.map((bill) => <li key={bill.id}>
        {bill.current ? "当前" : "留档"} · {bill.rowCount} 笔 · {orderDate(bill.createdAt)} · {bill.digest.slice(0, 12)}
      </li>)}</ul> : <p>当前账单未生成、未导入或渠道权限不可用。暂不判定漏单。</p>}
      {report.jobs.map((job) => <p className="field-hint" key={job.key}>
        {job.key.includes(":refund") ? "退款恢复" : "账单核查"} · 最近成功 {job.lastSuccess ? orderDate(job.lastSuccess) : "暂无"}
        {" · "}最近失败 {job.lastFailure ? orderDate(job.lastFailure) : "暂无"} · {job.pending} 笔待核查{job.failure ? ` · ${job.failure}` : ""}
      </p>)}
    </section>
    <p className="admin-count">共 {report.total} 项待核查</p>
    <ReportTable label="渠道差异" captions={["渠道流水", "差异", "发现时间", "核查记录"]} rows={report.differences.map((row) => ({
      id: row.id, cells: [row.channelRef, billDifferenceLabels[row.code as keyof typeof billDifferenceLabels] ?? row.code,
        orderDate(row.firstSeenAt), <div key="review">{row.reviews.map((review) => <p key={review.id}>{review.note} · {orderDate(review.createdAt)}</p>)}
          {writable && <details><summary>登记核查</summary><BillReviewForm id={row.id} /></details>}</div>],
    }))} />
    <Pagination page={report.page} pages={report.pages} href={(page) => `${base}?${new URLSearchParams({
      view: "wechat", date: report.date, bill: report.kind, kind: report.filter, page: String(page), scope: report.isolated ? "DEMO" : "LIVE",
    })}`} />
    <Link className="text-link" href="/admin/payments">查看原支付记录</Link>
  </AdminShell>;
}
export default function Page(props: { searchParams: Promise<ReportQuery> }) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
