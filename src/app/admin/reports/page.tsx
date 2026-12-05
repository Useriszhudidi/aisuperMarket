import { Suspense } from "react";
import { AdminShell } from "@/components/admin/shell";
import { CatalogLoading, TextLink } from "@/components/market/ui";
import { ExportButton, InvalidReport, ReportFilters, ReportMeta } from "@/components/reporting/ui";
import { canManageCatalog } from "@/lib/auth/permissions";
import { requireStaff } from "@/lib/auth/viewer";
import { reportWindow, type ReportQuery } from "@/lib/reporting/period";
import { canViewPayments } from "@/server/payments/config";
import { reportOptions } from "@/server/reporting/queries";

async function Content({ searchParams }: { searchParams: Promise<ReportQuery> }) {
  const { role } = await requireStaff();
  const query = await searchParams;
  const path = "/admin/reports";
  const financial = canViewPayments(role);
  if (financial && !reportWindow(query, "order")) return <AdminShell title="报表中心"><InvalidReport path={path} query={query} /></AdminShell>;
  const range = reportOptions({ ...query, basis: query.basis === "sale" ? "sale" : "order" }, "order");
  return <AdminShell title="报表中心">
    <div className="fulfillment-stack">
      {canManageCatalog(role) && <section className="form-panel"><h2>经营分析</h2>
        <p>按批次核对订单、履约、商品及需求转化。</p><TextLink href="/admin/analytics">打开经营总览</TextLink>
      </section>}
      {financial && <>
        <section className="form-panel"><h2>财务报表及导出</h2>
          <p>请在报表中选择日期和口径。每份 CSV 最多包含 1,000 行，超过上限时可缩小日期范围。</p>
          <div className="order-actions"><TextLink href="/admin/finance">资金明细与导出</TextLink>
            <TextLink href="/admin/finance/orders">订单财务与导出</TextLink><TextLink href="/admin/finance/reconciliation">异常核查</TextLink></div>
        </section>
        <section className="report-section"><h2>销售与需求导出</h2>
          <ReportFilters path={path} range={range} />
          <ReportMeta range={range} />
          <div className="order-actions"><ExportButton dataset="sales" range={range} label="导出商品销售 CSV" />
            <ExportButton dataset="sales" range={range} extra={{ dimension: "sku" }} label="导出 SKU 销售 CSV" />
            <ExportButton dataset="sales" range={range} extra={{ dimension: "category" }} label="导出分类销售 CSV" />
            <ExportButton dataset="funnel" range={range} label="导出需求转化 CSV" /></div>
        </section>
      </>}
    </div>
  </AdminShell>;
}
export default function Page(props: { searchParams: Promise<ReportQuery> }) {
  return <Suspense fallback={<CatalogLoading />}><Content {...props} /></Suspense>;
}
