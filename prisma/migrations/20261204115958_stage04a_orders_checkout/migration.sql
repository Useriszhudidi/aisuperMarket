BEGIN;

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('OPEN', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OrderCancelReason" AS ENUM ('CUSTOMER', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'CLOSED', 'FAILED');

-- CreateEnum
CREATE TYPE "ProcurementStatus" AS ENUM ('PENDING', 'PROCESSING', 'PURCHASED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "confirmationDigest" TEXT NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'OPEN',
    "currency" "Currency" NOT NULL DEFAULT 'CNY',
    "totalCents" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" "OrderCancelReason",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "skuId" TEXT NOT NULL,
    "supplierOfferId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "currency" "Currency" NOT NULL DEFAULT 'CNY',
    "unitPriceCents" INTEGER NOT NULL,
    "estimatedCostCents" INTEGER NOT NULL,
    "productSlug" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "skuCode" TEXT NOT NULL,
    "skuName" TEXT NOT NULL,
    "billingKind" "BillingKind" NOT NULL,
    "billingLabel" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "supplierOfferLabel" TEXT NOT NULL,
    "supplyLeadTime" TEXT NOT NULL,
    "supplyValidUntil" TIMESTAMP(3) NOT NULL,
    "deliveryKind" "DeliveryKind" NOT NULL,
    "delivery" TEXT NOT NULL,
    "timing" TEXT NOT NULL,
    "limits" TEXT NOT NULL,
    "refundTerms" TEXT NOT NULL,
    "refundPolicyVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalRef" TEXT,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "currency" "Currency" NOT NULL DEFAULT 'CNY',
    "receivedCents" INTEGER,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Procurement" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'SUCCEEDED',
    "supplierOfferId" TEXT NOT NULL,
    "status" "ProcurementStatus" NOT NULL DEFAULT 'PENDING',
    "actualCostCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Procurement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Order_number_key" ON "Order"("number");

-- CreateIndex
CREATE INDEX "Order_buyerId_createdAt_id_idx" ON "Order"("buyerId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Order_status_expiresAt_idx" ON "Order"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "Order_createdAt_id_idx" ON "Order"("createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Order_buyerId_requestId_key" ON "Order"("buyerId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderItem_orderId_key" ON "OrderItem"("orderId");

-- CreateIndex
CREATE INDEX "OrderItem_skuId_idx" ON "OrderItem"("skuId");

-- CreateIndex
CREATE INDEX "OrderItem_supplierOfferId_idx" ON "OrderItem"("supplierOfferId");

-- CreateIndex
CREATE INDEX "Payment_orderId_status_idx" ON "Payment"("orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_provider_externalRef_key" ON "Payment"("provider", "externalRef");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_id_orderId_status_key" ON "Payment"("id", "orderId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Procurement_orderId_key" ON "Procurement"("orderId");

-- CreateIndex
CREATE INDEX "Procurement_supplierOfferId_idx" ON "Procurement"("supplierOfferId");

-- CreateIndex
CREATE INDEX "Procurement_status_createdAt_idx" ON "Procurement"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "Sku"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_supplierOfferId_fkey" FOREIGN KEY ("supplierOfferId") REFERENCES "SupplierOffer"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Procurement" ADD CONSTRAINT "Procurement_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Procurement" ADD CONSTRAINT "Procurement_paymentId_orderId_paymentStatus_fkey" FOREIGN KEY ("paymentId", "orderId", "paymentStatus") REFERENCES "Payment"("id", "orderId", "status") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Procurement" ADD CONSTRAINT "Procurement_supplierOfferId_fkey" FOREIGN KEY ("supplierOfferId") REFERENCES "SupplierOffer"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A checkout can hold one positive amount and exactly one immutable item, checked at commit.
ALTER TABLE "Order" ADD CONSTRAINT "Order_valid_amount_and_expiry" CHECK (
  "totalCents" > 0 AND "expiresAt" > "createdAt" AND "confirmationDigest" ~ '^[0-9a-f]{64}$'
);
ALTER TABLE "Order" ADD CONSTRAINT "Order_cancellation_shape" CHECK (
  ("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL AND "cancelReason" IS NOT NULL AND "cancelledAt" >= "createdAt")
  OR ("status" <> 'CANCELLED' AND "cancelledAt" IS NULL AND "cancelReason" IS NULL)
);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_single_sku" CHECK (
  "quantity" = 1 AND "unitPriceCents" > 0 AND "estimatedCostCents" >= 0
);

CREATE FUNCTION check_order_item_at_commit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "OrderItem"
    WHERE "orderId" = NEW."id" AND "quantity" = 1
      AND "unitPriceCents" = NEW."totalCents" AND "currency" = NEW."currency"
  ) THEN
    RAISE EXCEPTION 'An order requires exactly one item with the same price and currency' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "Order_matches_item"
AFTER INSERT ON "Order" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_order_item_at_commit();

CREATE FUNCTION protect_order_item_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Order item snapshots are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "OrderItem_immutable" BEFORE UPDATE OR DELETE ON "OrderItem"
FOR EACH ROW EXECUTE FUNCTION protect_order_item_snapshot();

CREATE FUNCTION protect_order_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'New orders must be open' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - ARRAY['status', 'cancelledAt', 'cancelReason', 'updatedAt'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'cancelledAt', 'cancelReason', 'updatedAt']) THEN
    RAISE EXCEPTION 'Order identity and pricing are immutable' USING ERRCODE = '23514';
  END IF;

  IF OLD."status" <> 'OPEN' AND
      (NEW."status", NEW."cancelledAt", NEW."cancelReason") IS DISTINCT FROM
      (OLD."status", OLD."cancelledAt", OLD."cancelReason") THEN
    RAISE EXCEPTION 'Terminal order state is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" <> OLD."status" AND (
    (NEW."status" = 'CANCELLED' AND EXISTS (
      SELECT 1 FROM "Payment" WHERE "orderId" = NEW."id" AND "status" IN ('PENDING', 'SUCCEEDED')
    )) OR
    (NEW."status" = 'COMPLETED' AND NOT EXISTS (
      SELECT 1 FROM "Payment" WHERE "orderId" = NEW."id" AND "status" = 'SUCCEEDED'
    ))
  ) THEN
    RAISE EXCEPTION 'Order transition conflicts with payment state' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Order_protect_state" BEFORE INSERT OR UPDATE ON "Order"
FOR EACH ROW EXECUTE FUNCTION protect_order_state();

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_verified_receipt" CHECK (
  ("receivedCents" IS NULL OR "receivedCents" > 0) AND
  ("status" <> 'SUCCEEDED' OR (
    "receivedCents" IS NOT NULL AND "verifiedAt" IS NOT NULL AND length(trim(coalesce("externalRef", ''))) > 0
  ))
);
CREATE UNIQUE INDEX "Payment_one_verified_receipt_per_order" ON "Payment" ("orderId") WHERE "status" = 'SUCCEEDED';

CREATE FUNCTION protect_payment_state() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_order "Order"%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."orderId", NEW."provider", NEW."currency") IS DISTINCT FROM (OLD."orderId", OLD."provider", OLD."currency")
      OR (OLD."status" <> 'PENDING' AND NEW IS DISTINCT FROM OLD) THEN
      RAISE EXCEPTION 'Payment identity or terminal state cannot change' USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT * INTO parent_order FROM "Order" WHERE "id" = NEW."orderId" FOR UPDATE;
  IF NEW."status" IN ('PENDING', 'SUCCEEDED') AND parent_order."status" <> 'OPEN' THEN
    RAISE EXCEPTION 'Active payments require an open order' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND NEW."status" = 'PENDING' AND (parent_order."expiresAt" <= clock_timestamp() AT TIME ZONE 'UTC' OR EXISTS (
    SELECT 1 FROM "Payment" WHERE "orderId" = NEW."orderId" AND "status" = 'SUCCEEDED'
  )) THEN
    RAISE EXCEPTION 'An expired or paid order cannot start another payment' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" = 'SUCCEEDED' AND (
    NEW."receivedCents" IS DISTINCT FROM parent_order."totalCents" OR NEW."currency" IS DISTINCT FROM parent_order."currency"
  ) THEN
    RAISE EXCEPTION 'Verified payment must match the order amount and currency' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Payment_protect_state" BEFORE INSERT OR UPDATE ON "Payment"
FOR EACH ROW EXECUTE FUNCTION protect_payment_state();

-- The composite foreign key binds a task to a verified receipt on the same order.
ALTER TABLE "Procurement" ADD CONSTRAINT "Procurement_requires_paid_order" CHECK (
  "paymentStatus" = 'SUCCEEDED' AND ("actualCostCents" IS NULL OR "actualCostCents" >= 0)
);

COMMIT;
