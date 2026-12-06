import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { Pagination } from "@/components/market/pagination";
import { orderDate } from "@/components/orders/details";
import { ExportButton, InvalidReport, Metrics, ReportFilters, ReportMeta, ReportTable, Trend, displayMoney, reportParams } from "@/components/reporting/ui";
import { requireStaff } from "@/lib/auth/viewer";
import { reportWindow, yuan, type ReportQuery } from "@/lib/reporting/period";
import { canViewPayments } from "@/server/payments/config";
import { financeMovements, financeReport, movementLabels, type MovementRow } from "@/server/reporting/finance";

function ledgerLink(row: MovementRow) {
  if (row.kind === "ABNORMAL_RECEIPT") return "/admin/refunds?view=exceptions";
  if ((row.kind === "REFUND" || row.kind === "ABNORMAL_RETURN") && row.targetId) return `/admin/refunds/${row.targetId}`;
  if ((row.kind === "SPEND" || row.kind === "RECOVERY") && row.targetId) return `/admin/procurement/${row.targetId}`;
  return row.orderId ? `/admin/orders?id=${row.orderId}` : "/admin/payments?view=exceptions";
}

async function Content({ searchParams }: { searchParams: Promise<ReportQuery> }) {
  const viewer = await requireStaff(canViewPayments);
  const query = await searchParams;
  const path = "/admin/finance";
  if (!reportWindow(query, "cash")) return <AdminShell title="财务报表"><InvalidReport path={path} query={query} cash /></AdminShell>;
  const cutoff = new Date();
  const [report, list] = await Promise.all([financeReport(viewer.role, query, cutoff), financeMovements(viewer.role, query, false, cutoff)]);
  const { range, eligibility: e } = report;
  const sameRange = reportParams(range);
  const exceptions = report.totals.filter(({ kind }) => kind === "ABNORMAL_RECEIPT" || kind === "ABNORMAL_RETURN");
  const recorded = (...kinds: string[]) => report.totals.some(({ kind, currency }) => currency === "CNY" && kinds.includes(kind));
  const units = (amount: bigint | number, currency: string) => currency === "CNY" ? displayMoney(amount) : `${BigInt(amount).toLocaleString("zh-CN")} ${currency} 最小币值单位`;
  return <AdminShell title="财务报表">
    <ReportFilters path={path} range={range} cash>
      <label className="field"><span>明细类型</span><select name="kind" defaultValue={list.kind}>
        <option value="">全部流水</option>{Object.entries(movementLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
    </ReportFilters>
    <ReportMeta range={range} />
    <div className="order-actions"><TextLink href={`/admin/finance/orders?${sameRange}`}>按订单查看</TextLink>
      <TextLink href={`/admin/finance/reconciliation?${sameRange}`}>异常核查</TextLink></div>
    <section className="report-section"><h2>订单与有效成交</h2>
      <Metrics entries={[
        { label: range.basis === "cash" ? "本期新建订单金额" : "批次订单金额", value: displayMoney(e.orderCents), hint: `${e.orderCount} 笔订单` },
        { label: "当前待付款金额", value: displayMoney(e.awaitingCents), hint: `所选订单范围 · 另有 ${e.pendingVerification} 笔待核验` },
        { label: "已核验有效成交收款", value: displayMoney(report.sales) }, { label: "已核验正常退款", value: displayMoney(report.refunds) },
        { label: "有效成交净收款", value: displayMoney(report.netRevenue) },
        { label: "待采购预计成本", value: displayMoney(e.pendingCostCents), hint: "使用订单时的供应成本估计" },
      ]} />
    </section>
    <section className="report-section"><h2>已登记采购与渠道成本</h2>
      <Metrics entries={[
        { label: "实际采购支出", value: recorded("SPEND") ? displayMoney(report.spend) : "暂无记录" }, { label: "已确认供应商成本追回", value: recorded("RECOVERY") ? displayMoney(report.recovered) : "暂无记录" },
        { label: "净采购支出", value: recorded("SPEND", "RECOVERY") ? displayMoney(report.netSpend) : "暂无记录" }, { label: "已登记支付手续费", value: recorded("FEE") ? displayMoney(report.fee) : "暂无记录" },
        { label: "已追回手续费", value: recorded("FEE_RECOVERY") ? displayMoney(report.feeRecovered) : "暂无记录" }, { label: "净支付手续费", value: recorded("FEE", "FEE_RECOVERY") ? displayMoney(report.netFee) : "暂无记录" },
        { label: "交易贡献结余", value: yuan(report.contribution), hint: "按已核验交易记录计算，未扣税费和固定支出" },
        { label: "缺失成本 / 手续费订单", value: `${e.unknownCost} / ${e.unknownFee}` },
        { label: "结算金额待核对", value: String(e.unknownSettlement) },
        { label: "未确认采购 / 待确定发生日", value: `${e.pendingCost} / ${e.incompleteTime}` },
      ]} />
      {report.incomplete && <p className="report-attention" role="status">统计不完整。缺失的金额或日期保留为待核查，交易贡献结余暂不可确认。</p>}
      <p className="field-hint">已登记流向合计可为零。单笔未登记金额在订单明细中显示为未知。</p>
    </section>
    {range.basis === "cash" && <section className="report-section"><h2>收退款趋势</h2>
      <Trend labels={["有效成交收款", "正常退款"]} rows={report.trend.map((row) => ({ date: row.date, first: row.sales, second: row.refunds }))} />
    </section>}
    <section className="report-section"><h2>异常资金</h2>
      <ReportTable label="按币种汇总异常资金" captions={["资金类型", "币种", "金额", "流水数"]} rows={exceptions.map((row) => ({
        id: row.kind + row.currency, cells: [movementLabels[row.kind], row.currency, units(row.total, row.currency), row.count],
      }))} />
      <p className="field-hint">已核验异常退款划出按币种单列。原异常收款的退回目前没有可核对的结构化记录，仍需在异常实收入口人工核查。</p>
    </section>
    <section className="report-section" id="资金明细"><h2>资金明细</h2>
      <div className="order-actions"><ExportButton dataset="payments" range={range} extra={{ kind: list.kind }} label="导出收退款及手续费" />
        <ExportButton dataset="purchase" range={range} extra={{ kind: list.kind }} label="导出采购及追回" /></div>
      <p className="admin-count">共 {list.total} 条流水</p>
      <ReportTable label="资金明细" captions={["交易类型", "订单", "金额", "实际发生时间", "核查", "来源记录"]}
        rows={list.rows.map((row) => ({ id: row.kind + row.id, cells: [
          movementLabels[row.kind], row.number ?? "未关联", row.cents === null ? "应结金额待核查" : units(row.cents, row.currency), row.occurred ? orderDate(row.occurred) : "待核查",
          row.review ?? (row.issue ? "待核查" : "已登记"), <TextLink key="record" href={ledgerLink(row)}>查看记录</TextLink>,
        ] }))} />
      <Pagination page={list.page} pages={list.pages} href={(page) => `${path}?${reportParams(range, { page: String(page), kind: list.kind })}#资金明细`} />
    </section>
  </AdminShell>;
}

export default function Page(props: { searchParams: Promise<ReportQuery> }) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
