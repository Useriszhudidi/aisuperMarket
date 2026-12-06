import { Prisma, type Role } from "@prisma/client";
import { canReadAdmin } from "@/lib/auth/permissions";
import { HttpError } from "@/lib/http";
import { reportWindow, type ReportBasis, type ReportQuery, type ReportWindow } from "@/lib/reporting/period";
import { dataScope } from "@/server/operations/filters";
import { canViewPayments } from "@/server/payments/config";

export function requireFinancialReport(role: Role) {
  if (!canViewPayments(role)) throw new HttpError(403, "无权访问财务报表。");
}
export function requireAnalytics(role: Role) {
  if (!canReadAdmin(role)) throw new HttpError(403, "无权访问经营报表。");
}

export function reportOptions(query: ReportQuery, defaultBasis: ReportBasis, now?: Date) {
  const window = reportWindow(query, defaultBasis, now);
  if (!window) throw new HttpError(400, "请选择不超过 366 天且不晚于今天的日期范围。");
  const demo = dataScope({ scope: query.scope === "DEMO" ? "DEMO" : "LIVE" }) === "DEMO";
  return { ...window, demo };
}
export type ReportOptions = ReportWindow & { demo: boolean };
export const utc = (value: Date) => Prisma.sql`(${value}::timestamptz AT TIME ZONE 'UTC')`;
export const between = (column: Prisma.Sql, range: ReportOptions) =>
  Prisma.sql`${column} >= ${utc(range.start)} AND ${column} < ${utc(range.end)}`;

export function orderCohort(range: ReportOptions) {
  const period = range.basis === "sale" ? Prisma.sql`o."paidSimulated" = ${range.demo} AND ${between(Prisma.sql`o.paid`, range)}`
    : between(Prisma.sql`o.placed`, range);
  return Prisma.sql`
    cohort AS MATERIALIZED (
      SELECT o.* FROM "ReportOrder" o
      WHERE o.demo = ${range.demo} AND ${period}
    )
  `;
}

export function movements(range: ReportOptions) {
  const timing = range.basis === "cash"
    ? Prisma.sql`(${between(Prisma.sql`m.occurred`, range)} OR
          (m.occurred IS NULL AND m.recorded >= ${utc(range.start)}
            AND (source.paid IS NULL OR source.paid < ${utc(range.end)})))`
    : Prisma.sql`m."orderId" IN (SELECT id FROM cohort) AND (m.occurred IS NULL OR m.occurred <= ${utc(range.asOf)})`;
  return Prisma.sql`
    movements AS MATERIALIZED (
      SELECT m.*, source.number
      FROM "ReportMovement" m LEFT JOIN "ReportOrder" source ON source.id = m."orderId"
      WHERE m.simulated = ${range.demo} AND (${range.demo} OR NOT COALESCE(source.demo, false))
        AND m.recorded <= ${utc(range.asOf)} AND ${timing}
    )
  `;
}

// Coverage is based on source rows as known at the report timestamp, even when the cash period is older.
export function coverage(range: ReportOptions) {
  const membership = range.basis === "cash" ? Prisma.sql`SELECT id FROM cohort
    UNION SELECT "orderId" FROM movements WHERE kind NOT IN ('ABNORMAL_RECEIPT','ABNORMAL_RETURN')`
    : Prisma.sql`SELECT id FROM cohort`;
  return Prisma.sql`
    eligible AS MATERIALIZED (
      SELECT o.id, o.paid, o.expires, o.cents, o.status, o.number,
        sale."receiptId", sale."settledCents",
        EXISTS (
          SELECT 1 FROM "ReportMovement" m WHERE m."orderId" = o.id AND m.kind = 'REFUND'
            AND m.cents IS NULL AND m.recorded <= ${utc(range.asOf)}
        ) AS "unknownRefundSettlement",
        EXISTS (
          SELECT 1 FROM "RefundTransfer" t JOIN "Refund" r ON r.id = t."refundId"
          LEFT JOIN "ReportWeChatRefundEvidence" w ON w.id = t.id
          WHERE r."orderId" = o.id AND t.credited AND t.provider IN ('wechat','wechat_test')
            AND t."createdAt" <= ${utc(range.asOf)} AND (w.fee IS NULL OR w.recorded > ${utc(range.asOf)})
        ) AS "unknownRefundFee",
        EXISTS (SELECT 1 FROM "Payment" tp WHERE tp."orderId" = o.id AND tp.status = 'PENDING' AND tp."createdAt" <= ${utc(range.asOf)})
          OR EXISTS (SELECT 1 FROM "PaymentException" px WHERE px."orderId" = o.id AND px."createdAt" <= ${utc(range.asOf)}
            AND (px."resolvedAt" IS NULL OR px."resolvedAt" > ${utc(range.asOf)})) AS "awaitingCheck",
        p.id AS "procurementId", p.status AS "procurementStatus", p."purchasedAt",
        p.status = 'PURCHASED' AND p."purchasedAt" <= ${utc(range.asOf)} AS purchased,
        oi."estimatedCostCents",
        EXISTS (SELECT 1 FROM "ProcurementAttempt" a WHERE a."procurementId" = p.id AND
          a.status = 'PURCHASED' AND a."selfFulfilled" AND a."endedAt" <= ${utc(range.asOf)}) AS self,
        EXISTS (SELECT 1 FROM "ProcurementSpend" sp WHERE sp."procurementId" = p.id
          AND sp.simulated = ${range.demo} AND sp."createdAt" <= ${utc(range.asOf)}) AS spent,
        EXISTS (SELECT 1 FROM "PaymentFeeEntry" f WHERE f."receiptId" = sale."receiptId" AND
          f.simulated = ${range.demo} AND f.kind = 'CHARGED' AND f."createdAt" <= ${utc(range.asOf)}
          AND f."occurredAt" <= ${utc(range.asOf)}) AS fee,
        EXISTS (SELECT 1 FROM "Refund" r JOIN "RefundTransfer" t ON t."refundId" = r.id WHERE r."orderId" = o.id
          AND t.credited AND t.simulated = ${range.demo} AND t."createdAt" <= ${utc(range.asOf)}
          AND t."occurredAt" <= ${utc(range.asOf)}) AS refunded
      FROM "ReportOrder" o
      LEFT JOIN "ReportVerifiedSale" sale ON sale."orderId" = o.id
        AND sale.simulated = ${range.demo} AND sale.recorded <= ${utc(range.asOf)}
      LEFT JOIN "OrderItem" oi ON oi."orderId" = o.id
      LEFT JOIN "Procurement" p ON p."orderId" = o.id
      WHERE o.id IN (${membership})
    )
  `;
}

export const reportRows = 15;
export const exportRows = 1000;
