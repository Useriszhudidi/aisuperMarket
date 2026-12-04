-- CreateEnum
CREATE TYPE "SupportType" AS ENUM ('USAGE', 'NOT_DELIVERED', 'QUALITY', 'REFUND', 'OTHER');

-- CreateEnum
CREATE TYPE "SupportStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "RefundObservationStatus" AS ENUM ('UNKNOWN', 'PENDING', 'FAILED', 'SUCCEEDED');

-- CreateEnum
CREATE TYPE "PaymentFeeKind" AS ENUM ('CHARGED', 'RECOVERED');

-- AlterEnum
ALTER TYPE "RefundStatus" ADD VALUE 'WITHDRAWN';

-- AlterTable
ALTER TABLE "Refund" ADD COLUMN     "amountCents" INTEGER,
ADD COLUMN     "currency" "Currency" NOT NULL DEFAULT 'CNY',
ADD COLUMN     "paymentReceiptId" TEXT,
ADD COLUMN     "procurementConflictAt" TIMESTAMP(3),
ADD COLUMN     "requestKey" UUID NOT NULL DEFAULT gen_random_uuid(),
ADD COLUMN     "simulated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ticketId" TEXT;

-- CreateTable
CREATE TABLE "SupportTicket" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "assignedId" TEXT,
    "requestKey" UUID NOT NULL,
    "kind" "SupportType" NOT NULL,
    "status" "SupportStatus" NOT NULL DEFAULT 'OPEN',
    "subject" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "requestKey" UUID NOT NULL,
    "fromBuyer" BOOLEAN NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportEvent" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "status" "SupportStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundAttempt" (
    "id" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "requestKey" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "merchantRef" TEXT NOT NULL,
    "status" "RefundObservationStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RefundAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundEvent" (
    "id" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "attemptId" TEXT,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "provider" TEXT,
    "merchantRef" TEXT,
    "eventKey" TEXT,
    "digest" TEXT,
    "evidenceRef" TEXT,
    "outcome" "RefundObservationStatus",
    "issue" TEXT,
    "status" "RefundStatus",
    "publicNote" TEXT,
    "internalNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefundEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefundTransfer" (
    "id" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "merchantRef" TEXT NOT NULL,
    "externalRef" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "originalExternalRef" TEXT NOT NULL,
    "credited" BOOLEAN NOT NULL,
    "simulated" BOOLEAN NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefundTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MockRefundTransfer" (
    "requestKey" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MockRefundTransfer_pkey" PRIMARY KEY ("requestKey")
);

-- CreateTable
CREATE TABLE "AbnormalReceiptReview" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "requestKey" UUID NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AbnormalReceiptReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierRecovery" (
    "id" TEXT NOT NULL,
    "spendId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "externalRef" TEXT NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentFeeEntry" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "merchantRef" TEXT NOT NULL,
    "externalRef" TEXT NOT NULL,
    "kind" "PaymentFeeKind" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentFeeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupportTicket_buyerId_updatedAt_idx" ON "SupportTicket"("buyerId", "updatedAt");

-- CreateIndex
CREATE INDEX "SupportTicket_status_updatedAt_idx" ON "SupportTicket"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "SupportTicket_orderId_idx" ON "SupportTicket"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "SupportTicket_buyerId_requestKey_key" ON "SupportTicket"("buyerId", "requestKey");

-- CreateIndex
CREATE INDEX "SupportMessage_ticketId_createdAt_idx" ON "SupportMessage"("ticketId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupportMessage_ticketId_requestKey_key" ON "SupportMessage"("ticketId", "requestKey");

-- CreateIndex
CREATE INDEX "SupportEvent_ticketId_createdAt_idx" ON "SupportEvent"("ticketId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RefundAttempt_requestKey_key" ON "RefundAttempt"("requestKey");

-- CreateIndex
CREATE INDEX "RefundAttempt_refundId_createdAt_idx" ON "RefundAttempt"("refundId", "createdAt");

-- CreateIndex
CREATE INDEX "RefundEvent_refundId_createdAt_idx" ON "RefundEvent"("refundId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RefundEvent_provider_merchantRef_eventKey_key" ON "RefundEvent"("provider", "merchantRef", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "RefundTransfer_eventId_key" ON "RefundTransfer"("eventId");

-- CreateIndex
CREATE INDEX "RefundTransfer_refundId_credited_idx" ON "RefundTransfer"("refundId", "credited");

-- CreateIndex
CREATE UNIQUE INDEX "RefundTransfer_provider_merchantRef_externalRef_key" ON "RefundTransfer"("provider", "merchantRef", "externalRef");

-- CreateIndex
CREATE UNIQUE INDEX "AbnormalReceiptReview_requestKey_key" ON "AbnormalReceiptReview"("requestKey");

-- CreateIndex
CREATE INDEX "AbnormalReceiptReview_receiptId_createdAt_idx" ON "AbnormalReceiptReview"("receiptId", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierRecovery_spendId_idx" ON "SupplierRecovery"("spendId");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierRecovery_supplierId_externalRef_simulated_key" ON "SupplierRecovery"("supplierId", "externalRef", "simulated");

-- CreateIndex
CREATE INDEX "PaymentFeeEntry_receiptId_kind_idx" ON "PaymentFeeEntry"("receiptId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentFeeEntry_provider_merchantRef_externalRef_kind_key" ON "PaymentFeeEntry"("provider", "merchantRef", "externalRef", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_ticketId_key" ON "Refund"("ticketId");

-- CreateIndex
CREATE INDEX "Refund_status_createdAt_idx" ON "Refund"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Refund_paymentReceiptId_idx" ON "Refund"("paymentReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_requesterId_requestKey_key" ON "Refund"("requesterId", "requestKey");

-- AddForeignKey
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_assignedId_fkey" FOREIGN KEY ("assignedId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportMessage" ADD CONSTRAINT "SupportMessage_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportEvent" ADD CONSTRAINT "SupportEvent_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportEvent" ADD CONSTRAINT "SupportEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_paymentReceiptId_fkey" FOREIGN KEY ("paymentReceiptId") REFERENCES "PaymentReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundAttempt" ADD CONSTRAINT "RefundAttempt_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundEvent" ADD CONSTRAINT "RefundEvent_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundEvent" ADD CONSTRAINT "RefundEvent_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "RefundAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundEvent" ADD CONSTRAINT "RefundEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundTransfer" ADD CONSTRAINT "RefundTransfer_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefundTransfer" ADD CONSTRAINT "RefundTransfer_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "RefundEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AbnormalReceiptReview" ADD CONSTRAINT "AbnormalReceiptReview_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PaymentReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AbnormalReceiptReview" ADD CONSTRAINT "AbnormalReceiptReview_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierRecovery" ADD CONSTRAINT "SupplierRecovery_spendId_fkey" FOREIGN KEY ("spendId") REFERENCES "ProcurementSpend"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierRecovery" ADD CONSTRAINT "SupplierRecovery_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupplierRecovery" ADD CONSTRAINT "SupplierRecovery_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentFeeEntry" ADD CONSTRAINT "PaymentFeeEntry_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "PaymentReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentFeeEntry" ADD CONSTRAINT "PaymentFeeEntry_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Keep 05A requests and attach them to their actual receipt if one exists.
UPDATE "Refund" r SET "paymentReceiptId" = receipt.id, "amountCents" = receipt."amountCents",
  "simulated" = (receipt.provider = 'mock')
FROM "PaymentReceipt" receipt JOIN "Payment" p ON p.id = receipt."paymentId"
JOIN "PaymentEvent" e ON e.id = receipt."firstEventId"
JOIN "Order" o ON o.id = p."orderId"
WHERE r."orderId" = o.id AND p.status = 'SUCCEEDED' AND e.outcome = 'VERIFIED' AND e."orderId" = o.id
  AND p."receivedCents" = o."totalCents" AND receipt."amountCents" = o."totalCents" AND receipt."currencyCode" = 'CNY';

INSERT INTO "SupportTicket" (id, "orderId", "buyerId", "requestKey", kind, subject, "createdAt", "updatedAt")
SELECT 'refund-' || r.id, r."orderId", r."requesterId", r."requestKey", 'REFUND', '整单退款申请', r."createdAt", r."updatedAt"
FROM "Refund" r;
UPDATE "Refund" SET "ticketId" = 'refund-' || id;
INSERT INTO "SupportEvent" (id, "ticketId", "actorId", status, "createdAt")
SELECT 'legacy-' || r.id, r."ticketId", r."requesterId", 'OPEN', r."createdAt" FROM "Refund" r;
INSERT INTO "RefundEvent" (id, "refundId", "actorId", action, status, "createdAt")
SELECT 'legacy-' || r.id, r.id, r."requesterId", 'REQUEST', r.status, r."createdAt" FROM "Refund" r;

DROP INDEX "Refund_single_freeze";
CREATE UNIQUE INDEX "Refund_single_freeze" ON "Refund" ("orderId")
WHERE status IN ('REQUESTED', 'APPROVED', 'PROCESSING', 'FAILED', 'SUCCEEDED');
CREATE UNIQUE INDEX "RefundAttempt_single_unsettled" ON "RefundAttempt" ("refundId")
WHERE status IN ('PENDING', 'UNKNOWN');
CREATE UNIQUE INDEX "RefundTransfer_one_credit" ON "RefundTransfer" ("refundId") WHERE credited;

ALTER TABLE "Refund" ADD CONSTRAINT "Refund_positive_amount" CHECK (
  ("amountCents" IS NULL) = ("paymentReceiptId" IS NULL) AND ("amountCents" IS NULL OR "amountCents" > 0)
);
ALTER TABLE "RefundTransfer" ADD CONSTRAINT "RefundTransfer_positive_amount" CHECK ("amountCents" > 0 AND "currencyCode" ~ '^[A-Z]{3}$');
ALTER TABLE "SupplierRecovery" ADD CONSTRAINT "SupplierRecovery_positive_amount" CHECK ("amountCents" > 0);
ALTER TABLE "PaymentFeeEntry" ADD CONSTRAINT "PaymentFeeEntry_positive_amount" CHECK ("amountCents" > 0);

CREATE FUNCTION protect_refund_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Refund history is immutable' USING ERRCODE = '23514'; END IF;
  IF NEW."paymentReceiptId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "PaymentReceipt" p JOIN "Payment" pay ON pay.id = p."paymentId"
    JOIN "PaymentEvent" e ON e.id = p."firstEventId" JOIN "Order" o ON o.id = pay."orderId"
    WHERE p.id = NEW."paymentReceiptId" AND pay.status = 'SUCCEEDED' AND pay."orderId" = NEW."orderId"
      AND o."buyerId" = NEW."requesterId" AND e."orderId" = NEW."orderId" AND e.outcome = 'VERIFIED'
      AND p."amountCents" = NEW."amountCents" AND p."amountCents" = o."totalCents"
      AND p."currencyCode" = NEW.currency::text AND NEW.simulated = (p.provider = 'mock')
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
CREATE TRIGGER "Refund_protect" BEFORE INSERT OR UPDATE OR DELETE ON "Refund"
FOR EACH ROW EXECUTE FUNCTION protect_refund_state();

CREATE FUNCTION protect_aftercare_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Aftercare history is immutable' USING ERRCODE = '23514'; END;
$$;
CREATE TRIGGER "RefundEvent_immutable" BEFORE UPDATE OR DELETE ON "RefundEvent"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
CREATE TRIGGER "RefundTransfer_immutable" BEFORE UPDATE OR DELETE ON "RefundTransfer"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
CREATE TRIGGER "SupplierRecovery_immutable" BEFORE UPDATE OR DELETE ON "SupplierRecovery"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
CREATE TRIGGER "PaymentFeeEntry_immutable" BEFORE UPDATE OR DELETE ON "PaymentFeeEntry"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
CREATE TRIGGER "AbnormalReceiptReview_immutable" BEFORE UPDATE OR DELETE ON "AbnormalReceiptReview"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
CREATE TRIGGER "SupportMessage_immutable" BEFORE UPDATE OR DELETE ON "SupportMessage"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
CREATE TRIGGER "SupportEvent_immutable" BEFORE UPDATE OR DELETE ON "SupportEvent"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
