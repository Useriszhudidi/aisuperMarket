BEGIN;
ALTER TYPE "ProcurementHoldReason" ADD VALUE 'FUNDS_REVIEW';
ALTER TABLE "WeChatPaymentIntent" ADD COLUMN isolated BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PaymentEvent" ADD COLUMN "channelAmounts" JSONB;
ALTER TABLE "RefundEvent" ADD COLUMN "channelAmounts" JSONB, ADD COLUMN "channelExternalRef" TEXT;
ALTER TABLE "RefundAttempt"
  ADD COLUMN "channelOrderRef" TEXT, ADD COLUMN "originalExternalRef" TEXT, ADD COLUMN "channelAmountCents" INTEGER,
  ADD COLUMN "channelCurrency" TEXT, ADD COLUMN "channelNotifyUrl" TEXT, ADD COLUMN "nextAttemptAt" TIMESTAMP(3),
  ADD COLUMN "leaseUntil" TIMESTAMP(3), ADD COLUMN "leaseToken" TEXT, ADD COLUMN failures INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN sends INTEGER NOT NULL DEFAULT 0, ADD COLUMN "lastCheckedAt" TIMESTAMP(3),
  ADD CHECK (sends BETWEEN 0 AND 3 AND failures >= 0 AND ("leaseUntil" IS NULL) = ("leaseToken" IS NULL)),
  ADD CHECK (provider NOT IN ('wechat','wechat_test') OR (
     "channelOrderRef" IS NOT NULL AND "originalExternalRef" IS NOT NULL AND "channelAmountCents" IS NOT NULL
     AND "channelAmountCents" > 0 AND "channelCurrency" IS NOT NULL AND "channelCurrency" = 'CNY' AND "channelNotifyUrl" IS NOT NULL
  ));
CREATE INDEX "RefundAttempt_provider_nextAttemptAt_idx" ON "RefundAttempt" (provider, "nextAttemptAt");
CREATE FUNCTION protect_wechat_refund_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.provider IN ('wechat','wechat_test') AND
     (OLD."refundId", OLD."requestKey", OLD.provider, OLD."merchantRef", OLD."channelOrderRef", OLD."originalExternalRef",
      OLD."channelAmountCents", OLD."channelCurrency", OLD."channelNotifyUrl") IS DISTINCT FROM
     (NEW."refundId", NEW."requestKey", NEW.provider, NEW."merchantRef", NEW."channelOrderRef", NEW."originalExternalRef",
      NEW."channelAmountCents", NEW."channelCurrency", NEW."channelNotifyUrl")
  THEN RAISE EXCEPTION 'Immutable WeChat refund intent' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "RefundAttempt_wechat_identity" BEFORE UPDATE ON "RefundAttempt"
FOR EACH ROW EXECUTE FUNCTION protect_wechat_refund_attempt();

CREATE TABLE "ProcurementFunding" (
  id TEXT PRIMARY KEY, "orderId" TEXT NOT NULL REFERENCES "Order"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "bankReference" TEXT NOT NULL UNIQUE, "settlementRef" TEXT NOT NULL, "settledCents" INTEGER NOT NULL, "confirmedCents" INTEGER NOT NULL,
  "refundReserveCents" INTEGER NOT NULL, currency "Currency" NOT NULL DEFAULT 'CNY',
  "expiresAt" TIMESTAMP(3) NOT NULL, "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "actorId" TEXT NOT NULL REFERENCES "User"(id),
  CHECK ("settledCents" >= "confirmedCents" AND "confirmedCents" > 0 AND "refundReserveCents" >= 0 AND "refundReserveCents" <= "confirmedCents")
);
CREATE INDEX "ProcurementFunding_orderId_expiresAt_idx" ON "ProcurementFunding" ("orderId", "expiresAt");
CREATE TABLE "ProcurementReservation" (
  "attemptId" TEXT PRIMARY KEY REFERENCES "ProcurementAttempt"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "orderId" TEXT NOT NULL, "fundingId" TEXT NOT NULL REFERENCES "ProcurementFunding"(id) ON DELETE RESTRICT ON UPDATE CASCADE, "amountCents" INTEGER NOT NULL,
  currency "Currency" NOT NULL DEFAULT 'CNY', "expiresAt" TIMESTAMP(3) NOT NULL, status TEXT NOT NULL DEFAULT 'HELD',
  "spentCents" INTEGER, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "closedAt" TIMESTAMP(3),
  CHECK ("amountCents" >= 0 AND (("spentCents" >= 0 AND "spentCents" IS NOT NULL) = (status = 'SPENT'))
    AND status IN ('HELD','SPENT','RELEASED') AND ("closedAt" IS NULL) = (status = 'HELD'))
);
CREATE INDEX "ProcurementReservation_orderId_status_idx" ON "ProcurementReservation" ("orderId", status);
CREATE UNIQUE INDEX "ProcurementReservation_one_held" ON "ProcurementReservation" ("orderId") WHERE status = 'HELD';
CREATE TRIGGER "ProcurementFunding_immutable" BEFORE UPDATE OR DELETE ON "ProcurementFunding"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();

CREATE TABLE "WeChatBill" (
  id TEXT PRIMARY KEY, "merchantRef" TEXT NOT NULL, isolated BOOLEAN NOT NULL, "billDate" TEXT NOT NULL, kind TEXT NOT NULL,
  digest TEXT NOT NULL, current BOOLEAN NOT NULL DEFAULT true, "rowCount" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("merchantRef",isolated,"billDate",kind,digest)
);
CREATE INDEX "WeChatBill_isolated_billDate_kind_current_idx" ON "WeChatBill" (isolated,"billDate",kind,current);
CREATE UNIQUE INDEX "WeChatBill_one_current" ON "WeChatBill" ("merchantRef",isolated,"billDate",kind) WHERE current;
CREATE TABLE "WeChatBillRow" (
  id TEXT PRIMARY KEY, "billId" TEXT NOT NULL REFERENCES "WeChatBill"(id) ON DELETE RESTRICT ON UPDATE CASCADE, line INTEGER NOT NULL,
  kind TEXT NOT NULL, "channelRef" TEXT NOT NULL, "merchantRef" TEXT, "originalRef" TEXT, "occurredAt" TIMESTAMP(3) NOT NULL,
  "currencyCode" TEXT, "totalCents" BIGINT, "settlementCents" BIGINT, "discountCents" BIGINT, "feeCents" BIGINT, state TEXT,
  UNIQUE ("billId",line)
);
CREATE INDEX "WeChatBillRow_billId_channelRef_idx" ON "WeChatBillRow" ("billId","channelRef");
CREATE TABLE "WeChatBillDifference" (
  id TEXT PRIMARY KEY, "billId" TEXT NOT NULL REFERENCES "WeChatBill"(id) ON DELETE RESTRICT ON UPDATE CASCADE, key TEXT NOT NULL,
  "channelRef" TEXT NOT NULL, code TEXT NOT NULL, open BOOLEAN NOT NULL DEFAULT true,
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("billId",key)
);
CREATE INDEX "WeChatBillDifference_billId_open_code_idx" ON "WeChatBillDifference" ("billId",open,code);
CREATE TABLE "WeChatBillReview" (
  id TEXT PRIMARY KEY, "differenceId" TEXT NOT NULL REFERENCES "WeChatBillDifference"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL REFERENCES "User"(id), note TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "WeChatBillReview_differenceId_createdAt_idx" ON "WeChatBillReview" ("differenceId","createdAt");
CREATE TRIGGER "WeChatBillRow_immutable" BEFORE UPDATE OR DELETE ON "WeChatBillRow"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
CREATE TRIGGER "WeChatBillReview_immutable" BEFORE UPDATE OR DELETE ON "WeChatBillReview"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
CREATE TABLE "WeChatJobRun" (
  key TEXT PRIMARY KEY, "leaseToken" TEXT, "leaseUntil" TIMESTAMP(3), "lastSuccess" TIMESTAMP(3), "lastFailure" TIMESTAMP(3),
  pending INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, "nextAttemptAt" TIMESTAMP(3), failure TEXT
);
CREATE OR REPLACE FUNCTION protect_refund_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Refund history is immutable' USING ERRCODE = '23514'; END IF;
  IF NEW."paymentReceiptId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "PaymentReceipt" p JOIN "Payment" pay ON pay.id = p."paymentId"
    JOIN "PaymentEvent" e ON e.id = p."firstEventId" JOIN "Order" o ON o.id = pay."orderId"
    WHERE p.id = NEW."paymentReceiptId" AND pay.status = 'SUCCEEDED' AND pay."orderId" = NEW."orderId"
      AND o."buyerId" = NEW."requesterId" AND e."orderId" = NEW."orderId" AND e.outcome = 'VERIFIED'
      AND p."amountCents" = NEW."amountCents" AND p."amountCents" = o."totalCents"
      AND p."currencyCode" = NEW.currency::text AND NEW.simulated = (p.provider IN ('mock','wechat_test'))
  ) THEN RAISE EXCEPTION 'Refund must match the fully credited receipt' USING ERRCODE = '23514'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'REQUESTED' OR NEW."paymentReceiptId" IS NULL THEN
      RAISE EXCEPTION 'New refund requires a receipt and requested status' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(OLD) - ARRAY['status','updatedAt']) IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['status','updatedAt']) THEN
    RAISE EXCEPTION 'Refund terms are immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = NEW.status THEN RETURN NEW; END IF;
  IF NOT (
    (OLD.status = 'REQUESTED' AND NEW.status::text IN ('APPROVED', 'REJECTED', 'WITHDRAWN')) OR
    (OLD.status = 'APPROVED' AND NEW.status::text IN ('PROCESSING', 'REJECTED', 'WITHDRAWN')) OR
    (OLD.status = 'FAILED' AND NEW.status = 'PROCESSING') OR
    (OLD.status = 'PROCESSING' AND NEW.status IN ('SUCCEEDED', 'FAILED'))
  ) THEN RAISE EXCEPTION 'Invalid refund transition' USING ERRCODE = '23514'; END IF;
  IF NEW.status = 'PROCESSING' AND (
    NEW."amountCents" IS NULL OR NOT EXISTS(SELECT 1 FROM "RefundAttempt" a
      WHERE a."refundId" = NEW.id AND a.status IN ('PENDING','UNKNOWN'))
  ) THEN RAISE EXCEPTION 'Refund processing requires an active intention' USING ERRCODE = '23514'; END IF;
  IF NEW.status = 'SUCCEEDED' AND NOT EXISTS (
    SELECT 1 FROM "RefundTransfer" t JOIN "PaymentReceipt" r ON r.id = NEW."paymentReceiptId"
    JOIN "RefundEvent" e ON e.id = t."eventId" AND e."refundId" = NEW.id
    WHERE t."refundId" = NEW.id AND t.credited AND e.outcome = 'SUCCEEDED'
      AND t."amountCents" = NEW."amountCents" AND t."currencyCode" = NEW.currency::text AND t.provider = r.provider
      AND t."merchantRef" = r."merchantRef" AND t."originalExternalRef" = r."externalRef" AND t.simulated = NEW.simulated
  ) THEN RAISE EXCEPTION 'Refund success requires a verified transfer' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION protect_wechat_payment_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND
      (NEW."orderId", NEW."paymentId", NEW."outTradeNo", NEW."merchantId", NEW.isolated, NEW."appId", NEW."channelExpiresAt", NEW."createdAt")
      IS DISTINCT FROM
      (OLD."orderId", OLD."paymentId", OLD."outTradeNo", OLD."merchantId", OLD.isolated, OLD."appId", OLD."channelExpiresAt", OLD."createdAt") THEN
    RAISE EXCEPTION 'WeChat payment intent identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM "Payment" p JOIN "Order" o ON o.id = p."orderId"
    WHERE o.id = NEW."orderId" AND p.id = NEW."paymentId" AND p.provider = CASE WHEN NEW.isolated THEN 'wechat_test' ELSE 'wechat' END
      AND p.status = 'PENDING' AND NEW."channelExpiresAt" <= o."expiresAt"
  ) THEN
    RAISE EXCEPTION 'WeChat payment intent requires a matching pending payment' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE VIEW "ReportVerifiedSale" AS
SELECT p."orderId", r.id AS "receiptId", r."amountCents" AS cents, r."currencyCode" AS currency,
       r."receivedAt" AS occurred, r."createdAt" AS recorded, (r.provider IN ('mock','wechat_test')) AS simulated,
       CASE WHEN r.provider NOT IN ('wechat','wechat_test') THEN r."amountCents"
            WHEN e."channelAmounts"->>'payer_total' = e."channelAmounts"->>'total'
                 AND COALESCE(e."channelAmounts"->>'settlement_total', e."channelAmounts"->>'total') = e."channelAmounts"->>'total'
            THEN r."amountCents" END AS "settledCents"
FROM "PaymentReceipt" r
JOIN "Payment" p ON p.id = r."paymentId"
JOIN "PaymentEvent" e ON e.id = r."firstEventId"
JOIN "Order" o ON o.id = p."orderId"
WHERE p.status = 'SUCCEEDED' AND p."verifiedAt" IS NOT NULL AND e.outcome = 'VERIFIED'
  AND p.provider = r.provider AND r.provider = e.provider AND r.provider IN ('manual','mock','wechat','wechat_test')
  AND e."orderId" = o.id AND o.status <> 'CANCELLED'
  AND r."amountCents" = o."totalCents" AND p."receivedCents" = r."amountCents"
  AND r."currencyCode" = o.currency::text AND p.currency::text = r."currencyCode"
  AND r."receivedAt" >= CASE WHEN r.provider IN ('wechat','wechat_test') THEN date_trunc('second', o."createdAt") ELSE o."createdAt" END AND r."receivedAt" < o."expiresAt";


CREATE OR REPLACE VIEW "ReportOrder" AS
SELECT o.id, o.number, o."buyerId", o."createdAt" AS placed, o."expiresAt" AS expires,
       o."totalCents" AS cents, o.status, o.currency::text AS currency, o."quoteVersionId",
       sale."receiptId", sale.occurred AS paid, sale.recorded AS "paidRecorded", sale.simulated AS "paidSimulated",
       (u."isDemo" OR COALESCE(product."isDemo", false) OR COALESCE(category."isDemo", false)) AS "demoOrigin",
       (u."isDemo" OR COALESCE(product."isDemo", false) OR COALESCE(category."isDemo", false)
        OR COALESCE(sale.simulated, EXISTS (SELECT 1 FROM "Payment" pm WHERE pm."orderId" = o.id AND pm.provider IN ('mock','wechat_test')))) AS demo
FROM "Order" o JOIN "User" u ON u.id = o."buyerId"
LEFT JOIN "OrderItem" oi ON oi."orderId" = o.id
LEFT JOIN "Sku" sku ON sku.id = oi."skuId"
LEFT JOIN "Product" product ON product.id = sku."productId"
LEFT JOIN "Category" category ON category.id = product."categoryId"
LEFT JOIN "ReportVerifiedSale" sale ON sale."orderId" = o.id;



CREATE VIEW "ReportWeChatRefundEvidence" AS
SELECT t.id,
  CASE WHEN count(DISTINCT x."channelAmounts"->>'settlement_refund') = 1 THEN min(x."channelAmounts"->>'settlement_refund')::integer END AS settled,
  CASE WHEN count(DISTINCT x."channelAmounts"->>'refund_fee') = 1 THEN min(x."channelAmounts"->>'refund_fee')::integer END AS fee,
  count(DISTINCT x."channelAmounts"->>'settlement_refund') > 1 AS conflict,
  max(x."createdAt") FILTER (WHERE x."channelAmounts" ?| array['refund_fee','settlement_refund']) AS recorded
FROM "RefundTransfer" t
JOIN "RefundEvent" x ON x."refundId" = t."refundId" AND x."channelExternalRef" = t."externalRef"
  AND x.provider = t.provider AND x."merchantRef" = t."merchantRef" AND x.issue IS NULL AND x.outcome = 'SUCCEEDED'
WHERE t.provider IN ('wechat','wechat_test') AND t.credited
GROUP BY t.id;

CREATE OR REPLACE VIEW "ReportMovement" AS
SELECT s."receiptId" AS id, s."orderId", 'SALE'::text AS kind, s.currency, s."settledCents" AS cents, s.occurred, s.recorded, s.simulated,
       NULL::text AS issue, NULL::text AS "targetId"
FROM "ReportVerifiedSale" s
UNION ALL
SELECT r.id, e."orderId", 'ABNORMAL_RECEIPT', r."currencyCode", r."amountCents", r."receivedAt", r."createdAt",
       r.provider IN ('mock','wechat_test'), x.reason::text, r.id
FROM "PaymentReceipt" r JOIN "PaymentEvent" e ON e.id = r."firstEventId"
JOIN "PaymentException" x ON x."eventId" = e.id
LEFT JOIN "Order" o ON o.id = e."orderId"
WHERE r."paymentId" IS NULL AND e.outcome = 'EXCEPTION' AND e.state = 'SUCCEEDED'
  AND r.provider IN ('manual','mock','wechat','wechat_test') AND r.provider = e.provider
  AND x.reason NOT IN ('MERCHANT_MISMATCH','REFERENCE_CONFLICT')
  AND r."receivedAt" <= r."createdAt" AND (o.id IS NULL OR r."receivedAt" >= CASE WHEN r.provider IN ('wechat','wechat_test') THEN date_trunc('second', o."createdAt") ELSE o."createdAt" END)
UNION ALL
SELECT t.id, f."orderId", CASE WHEN t.credited THEN 'REFUND' ELSE 'ABNORMAL_RETURN' END,
       t."currencyCode", CASE WHEN t.provider NOT IN ('wechat','wechat_test') THEN t."amountCents"
          WHEN NOT t.credited THEN t."amountCents"
          ELSE COALESCE(rf.settled, CASE WHEN NOT rf.conflict AND s."settledCents" = s.cents
                AND e."channelAmounts"->>'payer_total'=e."channelAmounts"->>'total'
                AND e."channelAmounts"->>'payer_refund'=e."channelAmounts"->>'refund' THEN t."amountCents" END) END,
       CASE WHEN e.issue = 'TIME_MISMATCH' OR t."occurredAt" > t."createdAt" THEN NULL ELSE t."occurredAt" END,
       GREATEST(t."createdAt", rf.recorded)::timestamp(3), t.simulated, e.issue, f.id
FROM "RefundTransfer" t JOIN "Refund" f ON f.id = t."refundId" JOIN "RefundEvent" e ON e.id = t."eventId"
JOIN "ReportVerifiedSale" s ON s."receiptId" = f."paymentReceiptId" AND s."orderId" = f."orderId"
LEFT JOIN "ReportWeChatRefundEvidence" rf ON rf.id = t.id
WHERE e.outcome = 'SUCCEEDED' AND t.simulated = s.simulated AND (t.provider IN ('mock','wechat_test')) = t.simulated
  AND t.provider = e.provider AND t.provider IN ('manual','mock','wechat','wechat_test') AND t."merchantRef" = e."merchantRef"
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
WHERE f.simulated = s.simulated AND (f.provider IN ('mock','wechat_test')) = f.simulated
  AND (f.provider NOT IN ('wechat','wechat_test') OR f.kind = 'CHARGED')
UNION ALL
SELECT t.id, f."orderId", 'FEE_RECOVERY', t."currencyCode", rf.fee, t."occurredAt",
       GREATEST(t."createdAt", rf.recorded)::timestamp(3), t.simulated, NULL, f.id
FROM "RefundTransfer" t JOIN "Refund" f ON f.id = t."refundId"
JOIN "ReportVerifiedSale" s ON s."receiptId" = f."paymentReceiptId"
JOIN "ReportWeChatRefundEvidence" rf ON rf.id = t.id
WHERE t.credited AND t.simulated = s.simulated AND rf.fee IS NOT NULL AND rf.fee > 0;

COMMIT;
