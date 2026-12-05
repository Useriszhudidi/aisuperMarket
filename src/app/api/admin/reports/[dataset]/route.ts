import { getViewer } from "@/lib/auth/viewer";
import { authConfig } from "@/lib/auth/config";
import { db } from "@/lib/db";
import { HttpError, assertOrigin } from "@/lib/http";
import { csv } from "@/lib/reporting/csv";
import { reportZone } from "@/lib/reporting/period";
import { financeMovements, financeOrders, movementLabels } from "@/server/reporting/finance";
import { reportFunnel, salesRanking } from "@/server/reporting/analytics";
import { exportRows, requireFinancialReport } from "@/server/reporting/queries";

function param(search: URLSearchParams) {
  return Object.fromEntries(search.entries());
}
const protectedHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const time = (instant: Date | null) => instant?.toISOString();
const exportsSupported = ["orders", "payments", "purchase", "sales", "funnel"] as const;

export async function POST(request: Request, { params }: { params: Promise<{ dataset: string }> }) {
  try {
    assertOrigin(request, authConfig.origin);
    const viewer = await getViewer(request.headers);
    if (!viewer) throw new HttpError(401, "请先登录。");
    requireFinancialReport(viewer.role);
    const { dataset } = await params;
    if (!exportsSupported.some((item) => item === dataset)) throw new HttpError(404, "该报表不存在。");
    const input = param(new URL(request.url).searchParams);
    const shipment = await (async () => {
      if (dataset === "orders") {
        const result = await financeOrders(viewer.role, input, true);
        return { range: result.range, total: result.total,
          content: csv([["订单号", "下单时间 UTC", "有效收款时间 UTC", "订单金额 CNY 分", "订单状态", "收款分", "正常退款分",
            "采购支出分", "供应商追回分", "手续费分", "手续费追回分", "自有履约"],
          ...result.rows.map((r) => [r.number, time(r.placed), time(r.paid), r.cents, r.status, r.sales, r.refunds, r.cost, r.recovery, r.charged, r.feeRecovery, r.self ? "是" : ""])]) };
      }
      if (dataset === "payments" || dataset === "purchase") {
        const result = await financeMovements(viewer.role, { ...input, dataset }, true);
        return { range: result.range, total: result.total,
          content: csv([["记录类型", "关联订单号", "币种", "最小币值单位", "实际发生时间 UTC", "核查状态"],
            ...result.rows.map((r) => [movementLabels[r.kind], r.number, r.currency, r.cents, time(r.occurred), r.review ?? r.issue])]) };
      }
      if (dataset === "sales") {
        const result = await salesRanking(viewer.role, input);
        return { range: result.range, total: result.rows.length + (result.truncated ? 1 : 0),
          content: csv([["维度", "名称", "已付款订单", "已退款订单", "有效成交金额 CNY 分"],
            ...result.rows.map((r) => [result.dimension, r.name, r.paid, r.refunded, r.gross])]) };
      }
      const result = await reportFunnel(viewer.role, input);
      const f = result.funnel;
      return { range: result.range, total: 8, content: csv([["需求阶段", "唯一需求数"],
        ["提交", f.submitted], ["跟进", f.followed], ["匹配", f.matched], ["发报价", f.quoted],
        ["接受报价", f.accepted], ["下单", f.ordered], ["可信付款", f.paid], ["验收", f.completed]]) };
    })();
    const { range } = shipment;
    await db.auditLog.create({ data: { actorId: viewer.id, entity: "report-export", entityId: dataset, action: "EXPORT",
      change: { from: range.from, to: range.to, basis: range.basis, demo: range.demo, exported: Math.min(exportRows, shipment.total) } } });
    const name = `${dataset}-${range.demo ? "demo" : "live"}-${range.from}-${range.to}.csv`;
    return new Response(shipment.content, { headers: { ...protectedHeaders, "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`, "X-Report-Limit": String(exportRows),
      "X-Report-Row-Count": String(Math.min(exportRows, shipment.total)), "X-Report-Truncated": String(shipment.total > exportRows), "X-Report-Timezone": reportZone, "X-Report-As-Of": range.asOf.toISOString() } });
  } catch (error) {
    return Response.json({ error: error instanceof HttpError ? error.message : "暂时无法生成报表。" },
      { status: error instanceof HttpError ? error.status : 503, headers: protectedHeaders });
  }
}
