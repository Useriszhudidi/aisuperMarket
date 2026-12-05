import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { ExportButton, InvalidReport, Metrics, ReportFilters, ReportMeta, ReportTable, Trend, displayMoney, ratio, reportParams } from "@/components/reporting/ui";
import { canManageCatalog } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/viewer";
import { scenarios } from "@/lib/catalog/types";
import { demandSources } from "@/lib/demands/labels";
import { reportWindow, type ReportQuery } from "@/lib/reporting/period";
import { analyticsReport } from "@/server/reporting/analytics";

async function Content({ searchParams }: { searchParams: Promise<ReportQuery> }) {
  const viewer = await requireStaff(canManageCatalog);
  const query = await searchParams;
  const path = "/admin/analytics";
  if (!reportWindow(query, "order")) return <AdminShell title="经营总览"><InvalidReport path={path} query={query} /></AdminShell>;
  const report = await analyticsReport(viewer.role, query);
  const { range, overview: o, funnel } = report;
  const stage = [
    ["提交需求", funnel.submitted], ["已跟进", funnel.followed], ["已匹配", funnel.matched], ["已发报价", funnel.quoted],
    ["已接受报价", funnel.accepted], ["已下单", funnel.ordered], ["可信已付款", funnel.paid], ["已完成验收", funnel.completed],
  ] as const;
  const financial = viewer.role === "ADMIN";
  return <AdminShell title="经营总览">
    <ReportFilters path={path} range={range} />
    <ReportMeta range={range} />
    {financial && <TextLink href={`/admin/finance?${reportParams(range)}`}>查看财务报表</TextLink>}
    <section className="report-section"><h2>交易与履约</h2>
      <Metrics entries={[
        { label: "订单量", value: o.orders }, { label: "已付款订单", value: o.paid },
        { label: "累计客户数", value: o.customersAll, hint: `期间新增 ${o.customers} 位` }, { label: "实际购买客户", value: o.buyingCustomers },
        ...(financial ? [{ label: "成交客单价", value: o.paid && o.gross !== null ? displayMoney((o.gross + BigInt(Math.floor(o.paid / 2))) / BigInt(o.paid)) : "—",
          hint: `按原有效成交额计算 · ${o.paid} 笔` }] : []),
        { label: "全额退款率", value: ratio(o.refunds, o.paid), hint: `${o.refunds} 笔可信全额退款` },
        { label: "采购异常率", value: ratio(o.exceptions, o.procurement), hint: "含待核查、曾未知及已登记异常支出" },
        { label: "交付完成率", value: ratio(o.delivery, o.paid), hint: `客户验收 ${o.accepted} 笔` },
        { label: "平均交付耗时", value: o.averageMinutes === null ? "—" : `${(o.averageMinutes / 60).toFixed(1)} 小时`, hint: `${o.timingSamples} 笔有效样本` },
      ]} />
      <p className="field-hint">退款率和交付完成率均使用所选订单批次的可信付款单作分母。交付耗时从实收到交付完成。</p>
    </section>
    <section className="report-section"><h2>订单趋势</h2>
      <Trend labels={["订单量"]} rows={report.daily.map(({ date, orders }) => ({ date, first: BigInt(orders) }))} />
    </section>
    <section className="report-section" id="demand-funnel"><h2>需求成交漏斗</h2>
      <p className="field-hint">取当前日期范围内提交的同批需求，每个需求在每个阶段最多计一次。关闭与退款保留历史转化。</p>
      {financial && <ExportButton dataset="funnel" range={range} label="导出需求转化 CSV" />}
      <ol className="report-funnel">
        {stage.map(([label, count]) => <li key={label}><strong>{label}</strong>
          <meter value={count} min={0} max={Math.max(1, funnel.submitted)} aria-label={`${label}需求数`} />
          <span>{count} · {ratio(count, funnel.submitted)}</span>
        </li>)}
      </ol>
      <p className="field-hint">已提交的导购无匹配需求 {report.segments.filter(({ source }) => source === "GUIDE").reduce((count, row) => count + row.count, 0)} 条。
        匿名导购无匹配和访客转化缺少可核实记录，暂不可统计。</p>
      <h3>需求来源与场景</h3>
      <ReportTable label="需求分类" captions={["需求来源", "需求场景", "需求数"]} rows={report.segments.map((s) => ({
        id: s.source + String(s.scenario),
        cells: [demandSources[s.source as keyof typeof demandSources] ?? s.source, scenarios.find(({ id }) => id === s.scenario)?.name ?? "未分类", s.count],
      }))} />
    </section>
    <section className="report-section"><h2>商品销售排行</h2>
      {([
        ["商品", "product", report.products], ["SKU", "sku", report.skus], ["分类", "category", report.categories],
      ] as const).map(([title, dimension, values]) => <div className="report-ranked" key={dimension}>
        <h3>{title} · 前十</h3>
        {financial && <ExportButton dataset="sales" range={range} extra={{ dimension }} label={`导出${title}销售 CSV`} />}
        <ReportTable label={title + "销售情况"} captions={[title, "已付款订单", "已退款订单", ...(financial ? ["有效成交额"] : [])]}
          rows={values.map((row) => ({ id: row.id, cells: [row.name, row.paid, row.refunded, ...(financial ? [displayMoney(row.gross ?? BigInt(0))] : [])] }))} />
      </div>)}
      <p className="field-hint">分类使用商品当前归类。排行按可信已付款订单数排序。</p>
    </section>
    <section className="report-section"><h2>供应商履约</h2>
      <ReportTable label="供应商履约" captions={["供应商", "采购任务", "采购确认", "异常任务", "完成验收"]} rows={report.suppliers.map((row) => ({
        id: row.id, cells: [row.name, row.tasks, row.confirmed, row.exceptions, row.delivered],
      }))} />
      <p className="field-hint">按当前采购任务关联的供货方归集。表内数量是履约样本，未据此评定供应商质量。</p>
    </section>
  </AdminShell>;
}
export default function Page(props: { searchParams: Promise<ReportQuery> }) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
