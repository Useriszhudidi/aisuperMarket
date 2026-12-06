import { Prisma, type Role } from "@prisma/client";
import { db } from "@/lib/db";
import { pageNumber } from "@/components/market/pagination";
import type { ReportQuery } from "@/lib/reporting/period";
import { between, coverage, orderCohort, reportOptions, reportRows, requireFinancialReport, type ReportOptions } from "./queries";

export const reconciliationLabels: Record<string, string> = {
  DUPLICATE_PAYMENT: "重复付款", AMOUNT_MISMATCH: "金额不符", CURRENCY_MISMATCH: "币种不符", LATE_PAYMENT: "晚到账",
  STATUS_UNKNOWN: "支付结果未知", REFUND_UNKNOWN: "退款结果未知", REFUND_CONFLICT: "采购与退款冲突",
  COST_MISSING: "采购成本未登记", FEE_MISSING: "支付手续费未登记", PAYMENT_INCONSISTENT: "订单与成交资金记录不一致",
  SETTLEMENT_MISSING: "应结金额待核查", SPEND_DATE: "采购支出缺少实际日期", REFUND_TRANSFER: "异常退款划出待核查",
  UNKNOWN_ORDER: "渠道款项无匹配订单", ORDER_MISMATCH: "订单标识或时间不符", MERCHANT_MISMATCH: "商户不符", REFERENCE_CONFLICT: "流水冲突",
};
type Issue = { id: string; code: string; number: string | null; at: Date; state: string; href: string };

function issues(range: ReportOptions) {
  const window = (column: Prisma.Sql) => between(column, range);
  return Prisma.sql`
    WITH ${orderCohort(range)}, ${coverage(range)}, issues AS (
      SELECT x.id, x.reason::text AS code, o.number, x."createdAt" AS at,
        CASE WHEN x."resolvedAt" IS NOT NULL THEN '已处理'
          WHEN EXISTS (SELECT 1 FROM "PaymentReceipt" r JOIN "AbnormalReceiptReview" a ON a."receiptId" = r.id WHERE r."firstEventId" = e.id)
            THEN '已登记核查' ELSE '待核查' END AS state,
        '/admin/payments?view=exceptions&q=' || e."orderNumber" AS href
      FROM "PaymentException" x JOIN "PaymentEvent" e ON e.id = x."eventId"
      LEFT JOIN "ReportOrder" o ON o.id = x."orderId"
      WHERE ${window(Prisma.sql`x."createdAt"`)} AND (e.provider IN ('mock','wechat_test')) = ${range.demo}
        AND (${range.demo} OR NOT COALESCE(o.demo,false))
      UNION ALL
      SELECT w."orderId", 'STATUS_UNKNOWN', o.number, w."lastAttemptAt", '待核查', '/admin/payments?view=attempts&q=' || w."outTradeNo"
      FROM "WeChatPaymentIntent" w JOIN "ReportOrder" o ON o.id = w."orderId"
      WHERE w.status = 'REVIEW' AND ${window(Prisma.sql`w."lastAttemptAt"`)} AND w.isolated = ${range.demo} AND o.demo = ${range.demo}
      UNION ALL
      SELECT a.id, 'REFUND_UNKNOWN', o.number, a."updatedAt", '待核查', '/admin/refunds/' || r.id
      FROM "RefundAttempt" a JOIN "Refund" r ON r.id = a."refundId" JOIN "ReportOrder" o ON o.id = r."orderId"
      WHERE a.status = 'UNKNOWN' AND ${window(Prisma.sql`a."updatedAt"`)} AND a.provider IN ('manual','mock','wechat','wechat_test')
        AND r.simulated = ${range.demo} AND o.demo = ${range.demo}
      UNION ALL
      SELECT r.id, 'REFUND_CONFLICT', o.number, r."procurementConflictAt", '待核查', '/admin/refunds/' || r.id
      FROM "Refund" r JOIN "ReportOrder" o ON o.id = r."orderId"
      WHERE r.status IN ('REQUESTED','APPROVED','PROCESSING','FAILED') AND ${window(Prisma.sql`r."procurementConflictAt"`)}
        AND r.simulated = ${range.demo} AND o.demo = ${range.demo}
      UNION ALL
      SELECT e.id, missing.code, e.number, e.paid, '待补充', '/admin/finance/orders?q=' || e.number
      FROM eligible e CROSS JOIN LATERAL (VALUES
        ('COST_MISSING', NOT (e.self OR e.spent)), ('FEE_MISSING', NOT e.fee OR e."unknownRefundFee"), ('SETTLEMENT_MISSING', e."settledCents" IS NULL OR e."unknownRefundSettlement")
      ) missing(code, absent) WHERE e."receiptId" IS NOT NULL AND missing.absent
      UNION ALL
      SELECT p.id, 'PAYMENT_INCONSISTENT', o.number, p."verifiedAt", '待核查', '/admin/orders?id=' || o.id
      FROM "Payment" p JOIN "ReportOrder" o ON o.id = p."orderId" LEFT JOIN "ReportVerifiedSale" s ON s."orderId" = o.id
      WHERE p.status = 'SUCCEEDED' AND s."receiptId" IS NULL AND ${window(Prisma.sql`p."verifiedAt"`)}
        AND (p.provider IN ('mock','wechat_test')) = ${range.demo} AND (${range.demo} OR NOT o.demo)
      UNION ALL
      SELECT sp.id, 'SPEND_DATE', o.number, sp."createdAt", '发生日待核查', '/admin/procurement/' || p.id
      FROM "ProcurementSpend" sp JOIN "Procurement" p ON p.id = sp."procurementId" JOIN "ReportOrder" o ON o.id = p."orderId"
      WHERE sp."occurredAt" IS NULL AND ${window(Prisma.sql`sp."createdAt"`)}
        AND sp.simulated = ${range.demo} AND o.demo = ${range.demo}
      UNION ALL
      SELECT m.id, 'REFUND_TRANSFER', o.number, m.recorded, '待核查', '/admin/refunds/' || m."targetId"
      FROM "ReportMovement" m LEFT JOIN "ReportOrder" o ON o.id = m."orderId"
      WHERE m.kind = 'ABNORMAL_RETURN' AND ${window(Prisma.sql`m.recorded`)}
        AND m.simulated = ${range.demo} AND (${range.demo} OR NOT COALESCE(o.demo,false))
    )
  `;
}

export async function reconciliationReport(role: Role, query: ReportQuery) {
  requireFinancialReport(role);
  const range = { ...reportOptions(query, "order"), basis: "order" as const };
  const kind = typeof query.kind === "string" && Object.hasOwn(reconciliationLabels, query.kind) ? query.kind : "";
  const pending = query.state !== "all";
  const filter = Prisma.sql`(${kind} = '' OR code = ${kind}) AND (NOT ${pending} OR state <> '已处理')`;
  return db.$transaction(async (tx) => {
    const [{ total }] = await tx.$queryRaw<{ total: number }[]>`${issues(range)} SELECT count(*)::int AS total FROM issues WHERE ${filter}`;
    const pages = Math.max(1, Math.ceil(total / reportRows));
    const page = Math.min(pages, pageNumber(query.page));
    const rows = await tx.$queryRaw<Issue[]>`
      ${issues(range)} SELECT * FROM issues WHERE ${filter} ORDER BY at DESC NULLS LAST, code, id
      LIMIT ${reportRows} OFFSET ${(page - 1) * reportRows}
    `;
    return { range, pending, kind, total, page, pages, rows };
  }, { isolationLevel: "RepeatableRead", timeout: 25_000 });
}
