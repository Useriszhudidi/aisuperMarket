-- CreateEnum
CREATE TYPE "ProcurementAttemptStatus" AS ENUM ('STARTED', 'UNKNOWN', 'FAILED', 'PURCHASED', 'SPEND_EXCEPTION');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('PENDING', 'DELIVERED', 'ACCEPTED');

-- CreateEnum
CREATE TYPE "DeliveryEventKind" AS ENUM ('HANDOVER', 'MILESTONE', 'SHIPPED', 'SIGNED', 'SUPPLEMENT');

-- CreateEnum
CREATE TYPE "DeliverySecretKind" AS ENUM ('ACTIVATION_CODE', 'DIGITAL_MATERIAL');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'PROCESSING', 'SUCCEEDED', 'FAILED');

-- AlterEnum
ALTER TYPE "ProcurementHoldReason" ADD VALUE 'SPEND_EXCEPTION';

-- AlterTable
ALTER TABLE "SupplierOffer" ADD COLUMN     "selfFulfilled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Procurement" ADD COLUMN     "purchasedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ProcurementAttempt" (
    "id" TEXT NOT NULL,
    "procurementId" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "supplierOfferId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "offerLabel" TEXT NOT NULL,
    "plannedCostCents" INTEGER NOT NULL,
    "selfFulfilled" BOOLEAN NOT NULL,
    "simulated" BOOLEAN NOT NULL,
    "operatorId" TEXT NOT NULL,
    "reviewerId" TEXT,
    "status" "ProcurementAttemptStatus" NOT NULL DEFAULT 'STARTED',
    "actualCostCents" INTEGER,
    "externalOrderRef" TEXT,
    "evidenceRef" TEXT,
    "reason" TEXT,
    "eta" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProcurementAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Delivery" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" "DeliveryKind" NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "simulated" BOOLEAN NOT NULL,
    "deliveredAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "acceptedVersionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryVersion" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "event" "DeliveryEventKind" NOT NULL,
    "actorId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "instructions" TEXT,
    "expiresAt" TIMESTAMP(3),
    "carrier" TEXT,
    "trackingRef" TEXT,
    "evidenceRef" TEXT,
    "secretKind" "DeliverySecretKind",
    "sealed" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryRecipient" (
    "orderId" TEXT NOT NULL,
    "sealed" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryRecipient_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProcurementAttempt_procurementId_createdAt_idx" ON "ProcurementAttempt"("procurementId", "createdAt");

-- CreateIndex
CREATE INDEX "ProcurementAttempt_supplierOfferId_idx" ON "ProcurementAttempt"("supplierOfferId");

-- CreateIndex
CREATE UNIQUE INDEX "ProcurementAttempt_procurementId_requestId_key" ON "ProcurementAttempt"("procurementId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "ProcurementAttempt_supplierId_externalOrderRef_simulated_key" ON "ProcurementAttempt"("supplierId", "externalOrderRef", "simulated");

-- CreateIndex
CREATE UNIQUE INDEX "Delivery_orderId_key" ON "Delivery"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "Delivery_acceptedVersionId_key" ON "Delivery"("acceptedVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryVersion_deliveryId_version_key" ON "DeliveryVersion"("deliveryId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryVersion_deliveryId_requestId_key" ON "DeliveryVersion"("deliveryId", "requestId");

-- CreateIndex
CREATE INDEX "Refund_orderId_status_idx" ON "Refund"("orderId", "status");

-- AddForeignKey
ALTER TABLE "ProcurementAttempt" ADD CONSTRAINT "ProcurementAttempt_procurementId_fkey" FOREIGN KEY ("procurementId") REFERENCES "Procurement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcurementAttempt" ADD CONSTRAINT "ProcurementAttempt_supplierOfferId_fkey" FOREIGN KEY ("supplierOfferId") REFERENCES "SupplierOffer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcurementAttempt" ADD CONSTRAINT "ProcurementAttempt_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcurementAttempt" ADD CONSTRAINT "ProcurementAttempt_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcurementAttempt" ADD CONSTRAINT "ProcurementAttempt_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_acceptedVersionId_fkey" FOREIGN KEY ("acceptedVersionId") REFERENCES "DeliveryVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryVersion" ADD CONSTRAINT "DeliveryVersion_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "Delivery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryVersion" ADD CONSTRAINT "DeliveryVersion_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryRecipient" ADD CONSTRAINT "DeliveryRecipient_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Serialize the active external intention and preserve prior attempts.
CREATE UNIQUE INDEX "ProcurementAttempt_single_active" ON "ProcurementAttempt" ("procurementId")
WHERE "status" IN ('STARTED', 'UNKNOWN');
CREATE UNIQUE INDEX "Refund_single_freeze" ON "Refund" ("orderId")
WHERE "status" IN ('REQUESTED', 'APPROVED', 'PROCESSING', 'SUCCEEDED');

ALTER TABLE "ProcurementAttempt" ADD CONSTRAINT "ProcurementAttempt_result_shape" CHECK (
  "plannedCostCents" >= 0 AND ("actualCostCents" IS NULL OR "actualCostCents" >= 0) AND
  CASE
    WHEN "status" IN ('STARTED', 'UNKNOWN') THEN "endedAt" IS NULL AND "actualCostCents" IS NULL AND "evidenceRef" IS NULL
    WHEN "status" = 'FAILED' THEN "endedAt" IS NOT NULL AND "reviewerId" IS NOT NULL AND "actualCostCents" IS NULL
      AND "evidenceRef" IS NOT NULL AND "reason" IS NOT NULL
    ELSE "endedAt" IS NOT NULL AND "reviewerId" IS NOT NULL AND "evidenceRef" IS NOT NULL AND "eta" IS NOT NULL AND
      (("selfFulfilled" AND "actualCostCents" IS NULL AND "externalOrderRef" IS NULL) OR
       (NOT "selfFulfilled" AND "actualCostCents" IS NOT NULL AND "externalOrderRef" IS NOT NULL))
  END
);
ALTER TABLE "DeliveryVersion" ADD CONSTRAINT "DeliveryVersion_secret_shape" CHECK (
  ("sealed" IS NULL) = ("secretKind" IS NULL) AND "version" > 0 AND
  ("expiresAt" IS NULL OR "expiresAt" > "occurredAt")
);
ALTER TABLE "Delivery" ADD CONSTRAINT "Delivery_state_shape" CHECK (
  ("status" = 'PENDING') = ("deliveredAt" IS NULL) AND
  ("status" = 'ACCEPTED') = ("acceptedAt" IS NOT NULL AND "acceptedVersionId" IS NOT NULL) AND
  ("acceptedAt" IS NULL) = ("acceptedVersionId" IS NULL) AND
  ("acceptedAt" IS NULL OR "acceptedAt" >= "deliveredAt")
);

CREATE OR REPLACE FUNCTION protect_procurement_hold() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE active_attempt boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" NOT IN ('PENDING', 'ON_HOLD') THEN
      RAISE EXCEPTION 'New procurement must be pending or on hold' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" = NEW."status" THEN RETURN NEW; END IF;
  SELECT EXISTS(SELECT 1 FROM "ProcurementAttempt" a WHERE a."procurementId" = NEW.id
    AND a."supplierOfferId" = NEW."supplierOfferId" AND a.status = 'STARTED') INTO active_attempt;
  IF NEW."status" = 'PROCESSING' AND NOT (
    OLD."status" IN ('PENDING','ON_HOLD','FAILED') AND
    OLD."holdReason"::text IS DISTINCT FROM 'SPEND_EXCEPTION' AND active_attempt
  ) THEN
    RAISE EXCEPTION 'Procurement requires an eligible new intent' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" = 'PURCHASED' AND NOT (
    OLD."status" = 'PROCESSING' AND NEW."purchasedAt" IS NOT NULL AND EXISTS(
      SELECT 1 FROM "ProcurementAttempt" a WHERE a."procurementId" = NEW.id AND a.status = 'PURCHASED'
    )
  ) THEN
    RAISE EXCEPTION 'Procurement requires a confirmed attempt' USING ERRCODE = '23514';
  END IF;
  IF OLD."status" = 'PROCESSING' AND NEW."status" <> 'PURCHASED' AND NOT (
    (NEW."status" = 'FAILED' AND EXISTS(SELECT 1 FROM "ProcurementAttempt" a WHERE a."procurementId" = NEW.id AND a.status = 'FAILED')
      AND NOT EXISTS(SELECT 1 FROM "ProcurementAttempt" a WHERE a."procurementId" = NEW.id AND a.status IN ('STARTED','UNKNOWN'))) OR
    (NEW."status" = 'ON_HOLD' AND NEW."holdReason"::text = 'SPEND_EXCEPTION' AND
      EXISTS(SELECT 1 FROM "ProcurementAttempt" a WHERE a."procurementId" = NEW.id AND a.status = 'SPEND_EXCEPTION'))
  ) THEN
    RAISE EXCEPTION 'Procurement outcome must be reconciled' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION protect_procurement_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'STARTED' THEN RAISE EXCEPTION 'New intent must be started' USING ERRCODE = '23514'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' OR OLD.status NOT IN ('STARTED', 'UNKNOWN') OR NEW.status = 'STARTED' OR
    (to_jsonb(OLD) - ARRAY['status','actualCostCents','externalOrderRef','evidenceRef','reason','eta','endedAt','reviewerId','updatedAt'])
      IS DISTINCT FROM
    (to_jsonb(NEW) - ARRAY['status','actualCostCents','externalOrderRef','evidenceRef','reason','eta','endedAt','reviewerId','updatedAt'])
  THEN RAISE EXCEPTION 'Procurement intent and resolved results are immutable' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ProcurementAttempt_protect" BEFORE INSERT OR UPDATE OR DELETE ON "ProcurementAttempt"
FOR EACH ROW EXECUTE FUNCTION protect_procurement_attempt();

CREATE FUNCTION protect_procurement_financial_result() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'PURCHASED' OR OLD."holdReason"::text = 'SPEND_EXCEPTION' THEN
    IF TG_OP = 'DELETE' OR (to_jsonb(OLD) - 'updatedAt') IS DISTINCT FROM (to_jsonb(NEW) - 'updatedAt') THEN
      RAISE EXCEPTION 'Confirmed procurement results are immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Procurement_protect_financial_result" BEFORE UPDATE OR DELETE ON "Procurement"
FOR EACH ROW EXECUTE FUNCTION protect_procurement_financial_result();

CREATE FUNCTION protect_delivery_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Delivery versions are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "DeliveryVersion_immutable" BEFORE UPDATE OR DELETE ON "DeliveryVersion"
FOR EACH ROW EXECUTE FUNCTION protect_delivery_history();

CREATE FUNCTION enforce_delivery_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'COMPLETED' AND OLD.status <> 'COMPLETED' AND NOT EXISTS(
    SELECT 1 FROM "Delivery" d JOIN "DeliveryVersion" v ON v.id = d."acceptedVersionId" AND v."deliveryId" = d.id
    WHERE d."orderId" = NEW.id AND d.status = 'ACCEPTED'
  ) THEN RAISE EXCEPTION 'Order completion requires customer acceptance' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Order_protect_acceptance" BEFORE UPDATE OF "status" ON "Order"
FOR EACH ROW EXECUTE FUNCTION enforce_delivery_acceptance();
