CREATE TYPE "WeChatIntentStatus" AS ENUM ('PENDING', 'READY', 'REVIEW', 'CAPTURED', 'CLOSED');
CREATE TABLE "WeChatPaymentIntent" (
  "orderId" TEXT PRIMARY KEY REFERENCES "Order"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  "paymentId" TEXT NOT NULL UNIQUE REFERENCES "Payment"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  "outTradeNo" TEXT NOT NULL UNIQUE CHECK ("outTradeNo" ~ '^[A-Za-z0-9_-]{6,32}$'),
  "merchantId" TEXT NOT NULL,
  "appId" TEXT NOT NULL,
  "channelExpiresAt" TIMESTAMP(3) NOT NULL,
  "status" "WeChatIntentStatus" NOT NULL DEFAULT 'PENDING',
  "codeUrl" TEXT,
  "createAttempts" INTEGER NOT NULL DEFAULT 0 CHECK ("createAttempts" BETWEEN 0 AND 3),
  "failures" INTEGER NOT NULL DEFAULT 0 CHECK ("failures" >= 0),
  "leaseToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "nextAttemptAt" TIMESTAMP(3),
  "lastAttemptAt" TIMESTAMP(3),
  "cancelRequestedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("leaseToken" IS NULL) = ("leaseUntil" IS NULL)),
  CHECK ("codeUrl" IS NULL OR "status" IN ('READY', 'PENDING', 'REVIEW')),
  CHECK ("channelExpiresAt" > "createdAt")
);
CREATE INDEX "WeChatPaymentIntent_nextAttemptAt_leaseUntil_idx" ON "WeChatPaymentIntent"("nextAttemptAt", "leaseUntil");

CREATE FUNCTION protect_wechat_payment_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND
      (NEW."orderId", NEW."paymentId", NEW."outTradeNo", NEW."merchantId", NEW."appId", NEW."channelExpiresAt", NEW."createdAt")
      IS DISTINCT FROM
      (OLD."orderId", OLD."paymentId", OLD."outTradeNo", OLD."merchantId", OLD."appId", OLD."channelExpiresAt", OLD."createdAt") THEN
    RAISE EXCEPTION 'WeChat payment intent identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM "Payment" p JOIN "Order" o ON o.id = p."orderId"
    WHERE o.id = NEW."orderId" AND p.id = NEW."paymentId" AND p.provider = 'wechat'
      AND p.status = 'PENDING' AND NEW."channelExpiresAt" <= o."expiresAt"
  ) THEN
    RAISE EXCEPTION 'WeChat payment intent requires a matching pending payment' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "WeChatPaymentIntent_protect" BEFORE INSERT OR UPDATE ON "WeChatPaymentIntent"
FOR EACH ROW EXECUTE FUNCTION protect_wechat_payment_intent();

-- Extend the original ledger projections to include independently verified Native receipts.
CREATE OR REPLACE VIEW "ReportVerifiedSale" AS
SELECT p."orderId", r.id AS "receiptId", r."amountCents" AS cents, r."currencyCode" AS currency,
       r."receivedAt" AS occurred, r."createdAt" AS recorded, (r.provider = 'mock') AS simulated
FROM "PaymentReceipt" r
JOIN "Payment" p ON p.id = r."paymentId"
JOIN "PaymentEvent" e ON e.id = r."firstEventId"
JOIN "Order" o ON o.id = p."orderId"
WHERE p.status = 'SUCCEEDED' AND p."verifiedAt" IS NOT NULL AND e.outcome = 'VERIFIED'
  AND p.provider = r.provider AND r.provider = e.provider AND r.provider IN ('manual','mock','wechat')
  AND e."orderId" = o.id AND o.status <> 'CANCELLED'
  AND r."amountCents" = o."totalCents" AND p."receivedCents" = r."amountCents"
  AND r."currencyCode" = o.currency::text AND p.currency::text = r."currencyCode"
  AND r."receivedAt" >= CASE WHEN r.provider = 'wechat' THEN date_trunc('second', o."createdAt") ELSE o."createdAt" END AND r."receivedAt" < o."expiresAt";

CREATE OR REPLACE VIEW "ReportMovement" AS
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
  AND r.provider IN ('manual','mock','wechat') AND r.provider = e.provider
  AND x.reason NOT IN ('MERCHANT_MISMATCH','REFERENCE_CONFLICT')
  AND r."receivedAt" <= r."createdAt" AND (o.id IS NULL OR r."receivedAt" >= CASE WHEN r.provider = 'wechat' THEN date_trunc('second', o."createdAt") ELSE o."createdAt" END)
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
