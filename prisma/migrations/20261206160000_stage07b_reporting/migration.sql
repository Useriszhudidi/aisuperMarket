-- Preserve the original expense and proof. A historical entry may have no known occurrence time.
ALTER TABLE "ProcurementSpend" ADD COLUMN "occurredAt" TIMESTAMP(3);
ALTER TABLE "ProcurementSpend" ADD CONSTRAINT "ProcurementSpend_occurrence_precedes_record" CHECK ("occurredAt" <= "createdAt");
CREATE INDEX "PaymentReceipt_receivedAt_idx" ON "PaymentReceipt" ("receivedAt");
CREATE INDEX "RefundTransfer_occurredAt_idx" ON "RefundTransfer" ("occurredAt");
CREATE INDEX "SupplierRecovery_receivedAt_idx" ON "SupplierRecovery" ("receivedAt");
CREATE INDEX "PaymentFeeEntry_occurredAt_idx" ON "PaymentFeeEntry" ("occurredAt");
CREATE INDEX "ProcurementSpend_occurredAt_idx" ON "ProcurementSpend" ("occurredAt");
CREATE INDEX "ProcurementSpend_createdAt_idx" ON "ProcurementSpend" ("createdAt");
CREATE INDEX "GuideDemand_createdAt_idx" ON "GuideDemand" ("createdAt");

-- These are read-only projections over the original channel and fulfillment records.
CREATE VIEW "ReportVerifiedSale" AS
SELECT p."orderId", r.id AS "receiptId", r."amountCents" AS cents, r."currencyCode" AS currency,
       r."receivedAt" AS occurred, r."createdAt" AS recorded, (r.provider = 'mock') AS simulated
FROM "PaymentReceipt" r
JOIN "Payment" p ON p.id = r."paymentId"
JOIN "PaymentEvent" e ON e.id = r."firstEventId"
JOIN "Order" o ON o.id = p."orderId"
WHERE p.status = 'SUCCEEDED' AND p."verifiedAt" IS NOT NULL AND e.outcome = 'VERIFIED'
  AND p.provider = r.provider AND r.provider = e.provider AND r.provider IN ('manual','mock')
  AND e."orderId" = o.id AND o.status <> 'CANCELLED'
  AND r."amountCents" = o."totalCents" AND p."receivedCents" = r."amountCents"
  AND r."currencyCode" = o.currency::text AND p.currency::text = r."currencyCode"
  AND r."receivedAt" >= o."createdAt" AND r."receivedAt" < o."expiresAt";

CREATE VIEW "ReportOrder" AS
SELECT o.id, o.number, o."buyerId", o."createdAt" AS placed, o."expiresAt" AS expires,
       o."totalCents" AS cents, o.status, o.currency::text AS currency, o."quoteVersionId",
       sale."receiptId", sale.occurred AS paid, sale.recorded AS "paidRecorded", sale.simulated AS "paidSimulated",
       (u."isDemo" OR COALESCE(product."isDemo", false) OR COALESCE(category."isDemo", false)) AS "demoOrigin",
       (u."isDemo" OR COALESCE(product."isDemo", false) OR COALESCE(category."isDemo", false)
        OR COALESCE(sale.simulated, EXISTS (SELECT 1 FROM "Payment" pm WHERE pm."orderId" = o.id AND pm.provider = 'mock'))) AS demo
FROM "Order" o JOIN "User" u ON u.id = o."buyerId"
LEFT JOIN "OrderItem" oi ON oi."orderId" = o.id
LEFT JOIN "Sku" sku ON sku.id = oi."skuId"
LEFT JOIN "Product" product ON product.id = sku."productId"
LEFT JOIN "Category" category ON category.id = product."categoryId"
LEFT JOIN "ReportVerifiedSale" sale ON sale."orderId" = o.id;

CREATE VIEW "ReportMovement" AS
SELECT s."receiptId" AS id, s."orderId", 'SALE'::text AS kind, s.currency, s.cents, s.occurred, s.recorded, s.simulated,
       NULL::text AS issue, NULL::text AS "targetId"
FROM "ReportVerifiedSale" s
UNION ALL
SELECT r.id, e."orderId", 'ABNORMAL_RECEIPT', r."currencyCode", r."amountCents", r."receivedAt", r."createdAt",
       r.provider = 'mock', x.reason::text, r.id
FROM "PaymentReceipt" r JOIN "PaymentEvent" e ON e.id = r."firstEventId"
JOIN "PaymentException" x ON x."eventId" = e.id
LEFT JOIN "Order" o ON o.id = e."orderId"
WHERE r."paymentId" IS NULL AND e.outcome = 'EXCEPTION' AND e.state = 'SUCCEEDED'
  AND r.provider IN ('manual','mock') AND r.provider = e.provider
  AND x.reason NOT IN ('MERCHANT_MISMATCH','REFERENCE_CONFLICT')
  AND r."receivedAt" <= r."createdAt" AND (o.id IS NULL OR r."receivedAt" >= o."createdAt")
UNION ALL
SELECT t.id, f."orderId", CASE WHEN t.credited THEN 'REFUND' ELSE 'ABNORMAL_RETURN' END,
       t."currencyCode", t."amountCents",
       CASE WHEN e.issue = 'TIME_MISMATCH' OR t."occurredAt" > t."createdAt" THEN NULL ELSE t."occurredAt" END,
       t."createdAt", t.simulated, e.issue, f.id
FROM "RefundTransfer" t JOIN "Refund" f ON f.id = t."refundId" JOIN "RefundEvent" e ON e.id = t."eventId"
JOIN "ReportVerifiedSale" s ON s."receiptId" = f."paymentReceiptId" AND s."orderId" = f."orderId"
WHERE e.outcome = 'SUCCEEDED' AND t.simulated = s.simulated AND (t.provider = 'mock') = t.simulated
  AND t.provider = e.provider AND t.provider IN ('manual','mock') AND t."merchantRef" = e."merchantRef"
  AND (NOT t.credited OR (f.status = 'SUCCEEDED' AND t."currencyCode" = s.currency AND t."amountCents" = s.cents))
UNION ALL
SELECT sp.id, p."orderId", 'SPEND', s.currency, sp."amountCents", sp."occurredAt", sp."createdAt", sp.simulated,
       CASE WHEN sp.exception THEN 'SPEND_EXCEPTION' END, p.id
FROM "ProcurementSpend" sp JOIN "Procurement" p ON p.id = sp."procurementId"
JOIN "ReportVerifiedSale" s ON s."orderId" = p."orderId" WHERE sp.simulated = s.simulated
UNION ALL
SELECT rec.id, p."orderId", 'RECOVERY', s.currency, rec."amountCents", rec."receivedAt", rec."createdAt",
       rec.simulated, NULL, p.id
FROM "SupplierRecovery" rec JOIN "ProcurementSpend" sp ON sp.id = rec."spendId"
JOIN "Procurement" p ON p.id = sp."procurementId"
JOIN "ReportVerifiedSale" s ON s."orderId" = p."orderId" WHERE rec.simulated = sp.simulated AND sp.simulated = s.simulated
UNION ALL
SELECT f.id, s."orderId", CASE WHEN f.kind = 'CHARGED' THEN 'FEE' ELSE 'FEE_RECOVERY' END,
       s.currency, f."amountCents", f."occurredAt", f."createdAt", f.simulated, NULL, NULL
FROM "PaymentFeeEntry" f JOIN "ReportVerifiedSale" s ON s."receiptId" = f."receiptId"
WHERE f.simulated = s.simulated AND (f.provider = 'mock') = f.simulated;
