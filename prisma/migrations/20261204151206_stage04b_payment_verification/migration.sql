-- CreateEnum
CREATE TYPE "ProcurementHoldReason" AS ENUM ('OFFER_UNAVAILABLE', 'COST_INCREASED');

-- CreateEnum
CREATE TYPE "PaymentEventState" AS ENUM ('SUCCEEDED', 'FAILED', 'CLOSED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "PaymentEventOutcome" AS ENUM ('VERIFIED', 'EXCEPTION', 'IGNORED');

-- CreateEnum
CREATE TYPE "PaymentExceptionReason" AS ENUM ('UNKNOWN_ORDER', 'ORDER_MISMATCH', 'MERCHANT_MISMATCH', 'AMOUNT_MISMATCH', 'CURRENCY_MISMATCH', 'REFERENCE_CONFLICT', 'DUPLICATE_PAYMENT', 'LATE_PAYMENT', 'STATUS_UNKNOWN');

-- AlterEnum
ALTER TYPE "ProcurementStatus" ADD VALUE 'ON_HOLD';

-- AlterTable
ALTER TABLE "Procurement" ADD COLUMN     "holdReason" "ProcurementHoldReason";

-- CreateTable
CREATE TABLE "PaymentEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "merchantRef" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "externalRef" TEXT NOT NULL,
    "claimedOrderId" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "orderId" TEXT,
    "reviewerId" TEXT,
    "state" "PaymentEventState" NOT NULL,
    "outcome" "PaymentEventOutcome" NOT NULL,
    "payloadDigest" TEXT NOT NULL,
    "evidenceType" TEXT,
    "evidenceRef" TEXT,
    "amountCents" INTEGER,
    "currencyCode" TEXT,
    "receivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentReceipt" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "merchantRef" TEXT NOT NULL,
    "externalRef" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "firstEventId" TEXT NOT NULL,
    "paymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentException" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "orderId" TEXT,
    "reason" "PaymentExceptionReason" NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaymentEvent_orderId_createdAt_idx" ON "PaymentEvent"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentEvent_provider_merchantRef_externalRef_idx" ON "PaymentEvent"("provider", "merchantRef", "externalRef");

-- CreateIndex
CREATE INDEX "PaymentEvent_outcome_createdAt_idx" ON "PaymentEvent"("outcome", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentEvent_provider_merchantRef_eventKey_key" ON "PaymentEvent"("provider", "merchantRef", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_firstEventId_key" ON "PaymentReceipt"("firstEventId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_paymentId_key" ON "PaymentReceipt"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_provider_externalRef_key" ON "PaymentReceipt"("provider", "externalRef");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentException_eventId_key" ON "PaymentException"("eventId");

-- CreateIndex
CREATE INDEX "PaymentException_orderId_resolvedAt_idx" ON "PaymentException"("orderId", "resolvedAt");

-- CreateIndex
CREATE INDEX "PaymentException_resolvedAt_createdAt_idx" ON "PaymentException"("resolvedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "PaymentEvent" ADD CONSTRAINT "PaymentEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentEvent" ADD CONSTRAINT "PaymentEvent_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_firstEventId_fkey" FOREIGN KEY ("firstEventId") REFERENCES "PaymentEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "PaymentEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentException" ADD CONSTRAINT "PaymentException_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_positive_iso_amount" CHECK (
  "amountCents" > 0 AND "currencyCode" ~ '^[A-Z]{3}$'
);
ALTER TABLE "PaymentEvent" ADD CONSTRAINT "PaymentEvent_verified_payload" CHECK (
  "payloadDigest" ~ '^[a-f0-9]{64}$' AND
  ("state" <> 'SUCCEEDED' OR (
    "amountCents" IS NOT NULL AND "amountCents" > 0 AND "receivedAt" IS NOT NULL AND
    "currencyCode" IS NOT NULL AND "currencyCode" ~ '^[A-Z]{3}$'
  ))
);
ALTER TABLE "Procurement" ADD CONSTRAINT "Procurement_hold_shape" CHECK (
  ("status"::text = 'ON_HOLD') = ("holdReason" IS NOT NULL)
);

CREATE FUNCTION protect_observed_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Verified channel observations are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "PaymentEvent_immutable" BEFORE UPDATE OR DELETE ON "PaymentEvent"
FOR EACH ROW EXECUTE FUNCTION protect_observed_payment();
CREATE TRIGGER "PaymentReceipt_immutable" BEFORE UPDATE OR DELETE ON "PaymentReceipt"
FOR EACH ROW EXECUTE FUNCTION protect_observed_payment();

CREATE FUNCTION prohibit_cancellation_with_payment_exception() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'CANCELLED' AND OLD."status" <> 'CANCELLED' AND EXISTS (
    SELECT 1 FROM "PaymentException" WHERE "orderId" = NEW."id" AND "resolvedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'Unresolved payment exceptions block cancellation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Order_protect_payment_exceptions" BEFORE UPDATE OF "status" ON "Order"
FOR EACH ROW EXECUTE FUNCTION prohibit_cancellation_with_payment_exception();

CREATE FUNCTION protect_procurement_hold() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW."status"::text NOT IN ('PENDING', 'ON_HOLD') THEN
    RAISE EXCEPTION 'New procurement must be pending or on hold' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status"::text = 'ON_HOLD' AND NEW."status"::text NOT IN ('ON_HOLD', 'PENDING', 'CANCELLED') THEN
    RAISE EXCEPTION 'On-hold procurement cannot be executed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Procurement_protect_hold" BEFORE INSERT OR UPDATE OF "status" ON "Procurement"
FOR EACH ROW EXECUTE FUNCTION protect_procurement_hold();
