import { Prisma, type Role } from "@prisma/client";
import { db } from "@/lib/db";
import { canManageCatalog } from "@/lib/auth/permissions";
import { HttpError } from "@/lib/http";
import type { ReportQuery } from "@/lib/reporting/period";
import { between, exportRows, orderCohort, reportOptions, requireAnalytics, utc, type ReportOptions } from "./queries";

type Overview = { orders: number; paid: number; customers: number; customersAll: number; buyingCustomers: number; refunds: number;
  procurement: number; exceptions: number; delivery: number; accepted: number; timingSamples: number; averageMinutes: number | null };
type Rank = { id: string; name: string; paid: number; refunded: number; gross: bigint | null };
type Supplier = { id: string; name: string; tasks: number; confirmed: number; exceptions: number; delivered: number };
type Funnel = { submitted: number; followed: number; matched: number; quoted: number; accepted: number; ordered: number; paid: number; completed: number };
type Segment = { source: string; scenario: string | null; count: number };

function sample(range: ReportOptions) {
  return Prisma.sql`
    ${orderCohort(range)}, sample AS MATERIALIZED (
      SELECT c.id, c."buyerId", c.cents, sale.occurred AS paid, sp.id AS supply,
        oi."skuId", oi."skuName", oi."productName", sku."productId", product."categoryId", category.name AS category,
        p.id AS "procurementId", p.status AS procurement, d."deliveredAt", d."acceptedAt",
        EXISTS (SELECT 1 FROM "Refund" r JOIN "RefundTransfer" t ON t."refundId" = r.id
          WHERE r."orderId" = c.id AND t.credited AND t.simulated = ${range.demo}
            AND t."occurredAt" <= ${utc(range.asOf)} AND t."createdAt" <= ${utc(range.asOf)}) AS refunded,
        p.status IN ('ON_HOLD','FAILED') OR EXISTS (SELECT 1 FROM "ProcurementAttempt" a
          WHERE a."procurementId" = p.id AND a.status IN ('UNKNOWN','FAILED','SPEND_EXCEPTION') AND a."createdAt" <= ${utc(range.asOf)})
          OR EXISTS (SELECT 1 FROM "ProcurementSpend" ps WHERE ps."procurementId" = p.id AND ps.exception
            AND ps."createdAt" <= ${utc(range.asOf)})
          OR EXISTS (SELECT 1 FROM "AuditLog" al WHERE al.entity = 'procurement' AND al."entityId" = p.id
            AND al.action = 'OUTCOME_UNKNOWN' AND al."createdAt" <= ${utc(range.asOf)}) AS exception
      FROM cohort c
      JOIN "OrderItem" oi ON oi."orderId" = c.id JOIN "Sku" sku ON sku.id = oi."skuId"
      JOIN "Product" product ON product.id = sku."productId" JOIN "Category" category ON category.id = product."categoryId"
      LEFT JOIN "ReportVerifiedSale" sale ON sale."orderId" = c.id AND sale.simulated = ${range.demo}
        AND sale.recorded <= ${utc(range.asOf)}
      LEFT JOIN "Procurement" p ON p."orderId" = c.id AND p."createdAt" <= ${utc(range.asOf)}
      LEFT JOIN "SupplierOffer" so ON so.id = p."supplierOfferId" LEFT JOIN "Supplier" sp ON sp.id = so."supplierId"
      LEFT JOIN "Delivery" d ON d."orderId" = c.id
    )
  `;
}

function leadCohort(range: ReportOptions) {
  return Prisma.sql`
    leads AS MATERIALIZED (
      SELECT d.id, d.source::text, d.scenario, q.id AS quote
      FROM "GuideDemand" d
      LEFT JOIN "User" buyer ON buyer.id = d."buyerId" LEFT JOIN "User" creator ON creator.id = d."createdById"
      LEFT JOIN "SupplierOffer" so ON so.id = d."matchedOfferId" LEFT JOIN "Supplier" s ON s.id = so."supplierId"
      LEFT JOIN "Sku" sku ON sku.id = COALESCE(d."inquirySkuId", so."skuId") LEFT JOIN "Product" p ON p.id = sku."productId"
      LEFT JOIN "Category" category ON category.id = p."categoryId"
      LEFT JOIN "Quote" q ON q."demandId" = d.id
      WHERE ${between(Prisma.sql`d."createdAt"`, range)}
        AND (COALESCE(buyer."isDemo",false) OR COALESCE(creator."isDemo",false) OR COALESCE(p."isDemo",false)
          OR COALESCE(category."isDemo",false) OR COALESCE(s."isDemo",false)
          OR EXISTS (SELECT 1 FROM "QuoteVersion" v JOIN "ReportOrder" o ON o."quoteVersionId" = v.id WHERE v."quoteId" = q.id AND o.demo)) = ${range.demo}
    )
  `;
}

export async function funnelFor(tx: Prisma.TransactionClient, range: ReportOptions) {
  const [funnel] = await tx.$queryRaw<Funnel[]>`
    WITH ${leadCohort(range)}, stages AS (
      SELECT l.id,
        EXISTS (SELECT 1 FROM "DemandEvent" e WHERE e."demandId" = l.id AND e.action IN ('CLAIMED','FOLLOWUP')
          AND e."createdAt" <= ${utc(range.asOf)}) AS followed,
        EXISTS (SELECT 1 FROM "DemandEvent" e WHERE e."demandId" = l.id AND e.action = 'MATCHED'
          AND e."createdAt" <= ${utc(range.asOf)}) AS matched,
        EXISTS (SELECT 1 FROM "QuoteVersion" v WHERE v."quoteId" = l.quote AND v."sentAt" <= ${utc(range.asOf)}) AS quoted,
        EXISTS (SELECT 1 FROM "QuoteVersion" v WHERE v."quoteId" = l.quote AND v."acceptedAt" <= ${utc(range.asOf)}) AS accepted,
        EXISTS (SELECT 1 FROM "QuoteVersion" v JOIN "Order" o ON o."quoteVersionId" = v.id
          WHERE v."quoteId" = l.quote AND o."createdAt" <= ${utc(range.asOf)}) AS ordered,
        EXISTS (SELECT 1 FROM "QuoteVersion" v JOIN "Order" o ON o."quoteVersionId" = v.id
          JOIN "ReportVerifiedSale" sale ON sale."orderId" = o.id
          WHERE v."quoteId" = l.quote AND sale.simulated = ${range.demo} AND sale.recorded <= ${utc(range.asOf)}) AS paid,
        EXISTS (SELECT 1 FROM "QuoteVersion" v JOIN "Order" o ON o."quoteVersionId" = v.id
          JOIN "Delivery" d ON d."orderId" = o.id JOIN "ReportVerifiedSale" sale ON sale."orderId" = o.id
          WHERE v."quoteId" = l.quote AND sale.simulated = ${range.demo}
            AND sale.recorded <= ${utc(range.asOf)} AND d."acceptedAt" <= ${utc(range.asOf)}) AS completed
      FROM leads l
    )
    SELECT COUNT(*)::int AS submitted, COUNT(*) FILTER (WHERE followed)::int AS followed,
      COUNT(*) FILTER (WHERE matched)::int AS matched, COUNT(*) FILTER (WHERE quoted)::int AS quoted,
      COUNT(*) FILTER (WHERE accepted)::int AS accepted, COUNT(*) FILTER (WHERE ordered)::int AS ordered,
      COUNT(*) FILTER (WHERE paid)::int AS paid, COUNT(*) FILTER (WHERE completed)::int AS completed FROM stages
  `;
  const segments = await tx.$queryRaw<Segment[]>`
    WITH ${leadCohort(range)} SELECT source, scenario, count(*)::int AS count
    FROM leads GROUP BY source, scenario ORDER BY count DESC, source, scenario LIMIT 80
  `;
  return { funnel, segments };
}

export async function reportFunnel(role: Role, query: ReportQuery, now?: Date) {
  requireAnalytics(role);
  const range = reportOptions(query, "order", now);
  return db.$transaction(async (tx) => ({ range, ...await funnelFor(tx, range) }), { isolationLevel: "RepeatableRead" });
}

const group = {
  product: { key: Prisma.sql`"productId"`, name: Prisma.sql`"productName"` },
  sku: { key: Prisma.sql`"skuId"`, name: Prisma.sql`"productName" || ' · ' || "skuName"` },
  category: { key: Prisma.sql`"categoryId"`, name: Prisma.sql`category` },
};
type Dimension = keyof typeof group;
async function rank(tx: Prisma.TransactionClient, range: ReportOptions, dimension: Dimension, money: boolean, limit: number) {
  const { key, name } = group[dimension];
  // Whitelist columns are static SQL. OPS never receives money columns.
  return tx.$queryRaw<Rank[]>`
    WITH ${sample(range)}
    SELECT ${key} AS id, MIN(${name}) AS name, COUNT(*)::int AS paid,
      COUNT(*) FILTER (WHERE refunded)::int AS refunded,
      ${money ? Prisma.sql`SUM(cents)::bigint` : Prisma.sql`NULL::bigint`} AS gross
    FROM sample WHERE paid IS NOT NULL GROUP BY ${key} ORDER BY paid DESC, id LIMIT ${limit}
  `;
}

const orderBasis = (range: ReportOptions): ReportOptions => ({ ...range, basis: range.basis === "sale" ? "sale" : "order" });

export async function salesRanking(role: Role, query: ReportQuery) {
  requireAnalytics(role);
  if (role === "OPS") throw new HttpError(403, "无权导出销售金额。");
  const range = orderBasis(reportOptions(query, "order"));
  const dimension = query.dimension === "sku" || query.dimension === "category" ? query.dimension : "product";
  const rows = await rank(db, range, dimension, true, exportRows + 1);
  return { range, dimension, rows: rows.slice(0, exportRows), truncated: rows.length > exportRows };
}

export async function analyticsReport(role: Role, query: ReportQuery, now?: Date) {
  if (!canManageCatalog(role)) throw new HttpError(403, "无权访问运营分析。");
  const range = orderBasis(reportOptions(query, "order", now));
  return db.$transaction(async (tx) => {
    const money = role === "ADMIN";
    const [overview] = await tx.$queryRaw<(Overview & { gross: bigint | null })[]>`
      WITH ${sample(range)}
      SELECT COUNT(*)::int AS orders, COUNT(*) FILTER (WHERE paid IS NOT NULL)::int AS paid,
        (SELECT COUNT(*)::int FROM "User" u WHERE role = 'CUSTOMER' AND u."isDemo" = ${range.demo}
          AND ${between(Prisma.sql`u."createdAt"`, range)}) AS customers,
        (SELECT COUNT(*)::int FROM "User" u WHERE role = 'CUSTOMER' AND u."isDemo" = ${range.demo}
          AND u."createdAt" <= ${utc(range.asOf)}) AS "customersAll",
        COUNT(DISTINCT "buyerId") FILTER (WHERE paid IS NOT NULL)::int AS "buyingCustomers",
        COUNT(*) FILTER (WHERE paid IS NOT NULL AND refunded)::int AS refunds,
        COUNT("procurementId")::int AS procurement, COUNT(*) FILTER (WHERE "procurementId" IS NOT NULL AND exception)::int AS exceptions,
        COUNT(*) FILTER (WHERE paid IS NOT NULL AND "deliveredAt" <= ${utc(range.asOf)})::int AS delivery,
        COUNT(*) FILTER (WHERE paid IS NOT NULL AND "acceptedAt" <= ${utc(range.asOf)})::int AS accepted,
        COUNT(*) FILTER (WHERE paid IS NOT NULL AND "deliveredAt" BETWEEN paid AND ${utc(range.asOf)})::int AS "timingSamples",
        AVG(EXTRACT(epoch FROM ("deliveredAt" - paid)) / 60)
          FILTER (WHERE paid IS NOT NULL AND "deliveredAt" BETWEEN paid AND ${utc(range.asOf)})::float AS "averageMinutes",
        ${money ? Prisma.sql`SUM(cents) FILTER (WHERE paid IS NOT NULL)::bigint` : Prisma.sql`NULL::bigint`} AS gross
      FROM sample
    `;
    const suppliers = await tx.$queryRaw<Supplier[]>`
      WITH ${sample(range)} SELECT supply AS id, MIN(s.name) AS name, COUNT(*)::int AS tasks,
        COUNT(*) FILTER (WHERE procurement = 'PURCHASED')::int AS confirmed, COUNT(*) FILTER (WHERE exception)::int AS exceptions,
        COUNT(*) FILTER (WHERE "acceptedAt" <= ${utc(range.asOf)})::int AS delivered
      FROM sample JOIN "Supplier" s ON s.id = supply WHERE "procurementId" IS NOT NULL GROUP BY supply
      ORDER BY tasks DESC, id LIMIT 10
    `;
    const daily = await tx.$queryRaw<{ date: string; orders: number }[]>`
      WITH ${orderCohort(range)} SELECT ((${range.basis === "sale" ? Prisma.sql`paid` : Prisma.sql`placed`} + interval '8 hours')::date)::text AS date,
        count(*)::int AS orders FROM cohort GROUP BY 1 ORDER BY 1
    `;
    return { range, overview, suppliers, daily, products: await rank(tx, range, "product", money, 10),
      skus: await rank(tx, range, "sku", money, 10), categories: await rank(tx, range, "category", money, 10),
      ...await funnelFor(tx, range) };
  }, { isolationLevel: "RepeatableRead", timeout: 25_000 });
}
