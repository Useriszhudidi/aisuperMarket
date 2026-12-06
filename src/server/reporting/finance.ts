import { Prisma, type Role } from "@prisma/client";
import { db } from "@/lib/db";
import type { ReportQuery } from "@/lib/reporting/period";
import { pageNumber } from "@/components/market/pagination";
import { coverage, exportRows, movements, orderCohort, reportOptions, reportRows, requireFinancialReport, utc } from "./queries";

export const movementLabels = {
  SALE: "有效成交收款", ABNORMAL_RECEIPT: "异常收款", REFUND: "正常退款", ABNORMAL_RETURN: "异常退款划出",
  SPEND: "采购支出", RECOVERY: "供应商成本追回", FEE: "支付手续费", FEE_RECOVERY: "手续费追回",
} as const;
export type MovementKind = keyof typeof movementLabels;

type Aggregate = { kind: MovementKind; currency: string; total: bigint; count: number };
type Coverage = {
  orderCount: number; orderCents: bigint; awaitingCents: bigint; pendingVerification: number; pendingCostCents: bigint;
  unknownCost: number; unknownSettlement: number; unknownFee: number; pendingCost: number; incompleteTime: number; complete: number; ready: number;
};
type Trend = { date: string; sales: bigint; refunds: bigint };

function summarize(totals: Aggregate[], eligibility: Coverage) {
  const cny = (kind: MovementKind) => totals.find((row) => row.kind === kind && row.currency === "CNY")?.total ?? BigInt(0);
  const sales = cny("SALE");
  const refunds = cny("REFUND");
  const spend = cny("SPEND");
  const recovered = cny("RECOVERY");
  const fee = cny("FEE");
  const feeRecovered = cny("FEE_RECOVERY");
  const incomplete = !!(eligibility.unknownCost || eligibility.unknownSettlement || eligibility.unknownFee || eligibility.pendingCost || eligibility.incompleteTime);
  return { sales, refunds, spend, recovered, fee, feeRecovered, netRevenue: sales - refunds, netSpend: spend - recovered,
    netFee: fee - feeRecovered, incomplete,
    contribution: !incomplete && eligibility.ready > 0 ? sales - refunds - (spend - recovered) - (fee - feeRecovered) : null };
}

export async function financeReport(role: Role, query: ReportQuery, now?: Date) {
  requireFinancialReport(role);
  const range = reportOptions(query, "cash", now);
  return db.$transaction(async (tx) => {
    const totals = await tx.$queryRaw<Aggregate[]>`
      WITH ${orderCohort(range)}, ${movements(range)}
      SELECT kind, currency, SUM(cents)::bigint AS total, count(*)::int AS count
      FROM movements WHERE cents IS NOT NULL AND (occurred IS NOT NULL OR ${range.basis !== "cash"} AND kind = 'SPEND')
      GROUP BY kind, currency ORDER BY kind, currency
    `;
    const [eligibility] = await tx.$queryRaw<Coverage[]>`
      WITH ${orderCohort(range)}, ${movements(range)}, ${coverage(range)}
      SELECT (SELECT count(*)::int FROM cohort) AS "orderCount",
        (SELECT COALESCE(SUM(cents),0)::bigint FROM cohort) AS "orderCents",
        COALESCE(SUM(cents) FILTER (WHERE id IN (SELECT id FROM cohort) AND "receiptId" IS NULL
          AND NOT "awaitingCheck" AND status = 'OPEN' AND expires > ${utc(range.asOf)}),0)::bigint AS "awaitingCents",
        COUNT(*) FILTER (WHERE id IN (SELECT id FROM cohort) AND "receiptId" IS NULL
          AND status = 'OPEN' AND "awaitingCheck")::int AS "pendingVerification",
        COALESCE(SUM("estimatedCostCents") FILTER (WHERE "receiptId" IS NOT NULL AND purchased IS NOT TRUE
          AND NOT spent AND NOT refunded AND status = 'OPEN'),0)::bigint AS "pendingCostCents",
        COUNT(*) FILTER (WHERE "receiptId" IS NOT NULL AND NOT (spent OR self))::int AS "unknownCost",
        COUNT(*) FILTER (WHERE "receiptId" IS NOT NULL AND (NOT fee OR "unknownRefundFee"))::int AS "unknownFee",
        COUNT(*) FILTER (WHERE "receiptId" IS NOT NULL AND ("settledCents" IS NULL OR "unknownRefundSettlement"))::int AS "unknownSettlement",
        COUNT(*) FILTER (WHERE "receiptId" IS NOT NULL AND purchased IS NOT TRUE)::int AS "pendingCost",
        (SELECT COUNT(*)::int FROM movements WHERE occurred IS NULL AND (${range.basis === "cash"} OR kind <> 'SPEND')) AS "incompleteTime",
        COUNT(*) FILTER (WHERE "receiptId" IS NOT NULL AND purchased AND (spent OR self) AND fee AND "settledCents" IS NOT NULL AND NOT "unknownRefundSettlement" AND NOT "unknownRefundFee")::int AS complete,
        COUNT(*) FILTER (WHERE "receiptId" IS NOT NULL)::int AS ready
      FROM eligible
    `;
    const trend = range.basis === "cash" ? await tx.$queryRaw<Trend[]>`
      WITH ${orderCohort(range)}, ${movements(range)}
      SELECT (occurred + interval '8 hours')::date::text AS date,
        COALESCE(SUM(cents) FILTER (WHERE kind = 'SALE'),0)::bigint AS sales,
        COALESCE(SUM(cents) FILTER (WHERE kind = 'REFUND'),0)::bigint AS refunds
      FROM movements WHERE occurred IS NOT NULL AND currency = 'CNY' AND kind IN ('SALE','REFUND')
      GROUP BY 1 ORDER BY 1
    ` : [];
    return { range, totals, eligibility, trend, ...summarize(totals, eligibility) };
  }, { isolationLevel: "RepeatableRead", timeout: 25_000 });
}

export type FinanceOrderRow = { id: string; number: string; placed: Date; paid: Date | null; expires: Date;
  cents: number; status: string; procurementStatus: string | null; purchased: boolean | null;
  spent: boolean; self: boolean; fee: boolean; refunded: boolean; receiptId: string | null; sales: bigint | null;
  refunds: bigint | null; cost: bigint | null; recovery: bigint | null; charged: bigint | null; feeRecovery: bigint | null;
};
export async function financeOrders(role: Role, query: ReportQuery, exporting = false) {
  requireFinancialReport(role);
  const range = reportOptions(query, "order");
  const cohort = { ...range, basis: range.basis === "cash" ? "order" as const : range.basis };
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 70) : "";
  const state = query.state === "paid" || query.state === "unpaid" ? query.state : "";
  const condition = Prisma.sql`(${q} = '' OR eligible.number ILIKE '%' || ${q.replace(/[\\%_]/g, "\\$&")} || '%')
    AND (${state} = '' OR (${state} = 'paid' AND eligible."receiptId" IS NOT NULL)
    OR (${state} = 'unpaid' AND eligible."receiptId" IS NULL AND NOT eligible."awaitingCheck" AND eligible.status = 'OPEN' AND eligible.expires > ${utc(range.asOf)}))`;
  return db.$transaction(async (tx) => {
    const qualified = Prisma.sql`WITH ${orderCohort(cohort)}, ${coverage(cohort)}`;
    const [{ total }] = await tx.$queryRaw<{ total: number }[]>`${qualified} SELECT count(*)::int AS total FROM eligible WHERE ${condition}`;
    const pages = Math.max(1, Math.ceil(total / reportRows));
    const page = Math.min(pages, pageNumber(query.page));
    const rows = await tx.$queryRaw<FinanceOrderRow[]>`
      ${qualified}, listing AS MATERIALIZED (
        SELECT eligible.*, cohort.placed FROM eligible JOIN cohort USING (id)
        WHERE ${condition} ORDER BY cohort.placed DESC, eligible.id DESC
        LIMIT ${exporting ? exportRows : reportRows} OFFSET ${exporting ? 0 : (page - 1) * reportRows}
      ), posted AS (
        SELECT m."orderId",
          SUM(m.cents) FILTER (WHERE kind = 'SALE')::bigint AS sales,
          SUM(m.cents) FILTER (WHERE kind = 'REFUND')::bigint AS refunds,
          SUM(m.cents) FILTER (WHERE kind = 'SPEND')::bigint AS cost,
          SUM(m.cents) FILTER (WHERE kind = 'RECOVERY')::bigint AS recovery,
          SUM(m.cents) FILTER (WHERE kind = 'FEE')::bigint AS charged,
          SUM(m.cents) FILTER (WHERE kind = 'FEE_RECOVERY')::bigint AS "feeRecovery"
        FROM "ReportMovement" m JOIN listing l ON l.id = m."orderId"
        WHERE m.simulated = ${range.demo} AND m.currency = 'CNY' AND m.recorded <= ${utc(range.asOf)}
          AND (m.occurred <= ${utc(range.asOf)} OR m.kind = 'SPEND' AND m.occurred IS NULL)
        GROUP BY m."orderId"
      )
      SELECT listing.*, posted.sales, posted.refunds, posted.cost, posted.recovery, posted.charged, posted."feeRecovery"
      FROM listing LEFT JOIN posted ON posted."orderId" = listing.id ORDER BY placed DESC, id DESC
    `;
    return { rows, range: cohort, total, page, pages, state, q };
  }, { isolationLevel: "RepeatableRead", timeout: 25_000 });
}

export type MovementRow = { id: string; orderId: string | null; number: string | null; kind: MovementKind; currency: string;
  cents: number | null; occurred: Date | null; issue: string | null; targetId: string | null; review: string | null };
export async function financeMovements(role: Role, query: ReportQuery, exporting = false, now?: Date) {
  requireFinancialReport(role);
  const range = reportOptions(query, "cash", now);
  const kind = typeof query.kind === "string" && Object.hasOwn(movementLabels, query.kind) ? query.kind : "";
  const group = query.dataset === "purchase" ? "purchase" : query.dataset === "payments" ? "payments" : "";
  const clause = Prisma.sql`(${kind} = '' OR kind = ${kind}) AND
    (${group} = '' OR (${group} = 'purchase' AND kind IN ('SPEND','RECOVERY'))
      OR (${group} = 'payments' AND kind IN ('SALE','REFUND','ABNORMAL_RECEIPT','ABNORMAL_RETURN','FEE','FEE_RECOVERY')))`;
  return db.$transaction(async (tx) => {
    const [{ total }] = await tx.$queryRaw<{ total: number }[]>`
      WITH ${orderCohort(range)}, ${movements(range)}
      SELECT count(*)::int AS total FROM movements WHERE ${clause}
    `;
    const pages = Math.max(1, Math.ceil(total / reportRows));
    const page = Math.min(pages, pageNumber(query.page));
    const rows = await tx.$queryRaw<MovementRow[]>`
      WITH ${orderCohort(range)}, ${movements(range)}, listing AS (
        SELECT * FROM movements WHERE ${clause} ORDER BY occurred DESC NULLS LAST, kind, id
        LIMIT ${exporting ? exportRows : reportRows} OFFSET ${exporting ? 0 : (page - 1) * reportRows}
      )
      SELECT l.id, l."orderId", l.number, l.kind, l.currency, l.cents, l.occurred, l.issue, l."targetId",
        CASE WHEN l.kind = 'ABNORMAL_RECEIPT' THEN CASE
          WHEN px."resolvedAt" IS NOT NULL THEN '已处理'
          WHEN EXISTS (SELECT 1 FROM "AbnormalReceiptReview" a WHERE a."receiptId" = l.id) THEN '已登记核查'
          ELSE '待核查' END END AS review
      FROM listing l
      LEFT JOIN "PaymentReceipt" r ON l.kind = 'ABNORMAL_RECEIPT' AND r.id = l.id
      LEFT JOIN "PaymentException" px ON px."eventId" = r."firstEventId"
      ORDER BY l.occurred DESC NULLS LAST, l.kind, l.id
    `;
    return { rows, range, total, page, pages, kind };
  }, { isolationLevel: "RepeatableRead", timeout: 25_000 });
}
