-- CreateEnum
CREATE TYPE "DemandSource" AS ENUM ('GUIDE', 'PERSONAL', 'ENTERPRISE', 'MANUAL', 'INQUIRY');

-- CreateEnum
CREATE TYPE "DemandStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'MATCHED', 'QUOTED', 'CONVERTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "QuoteStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'WITHDRAWN');

-- AlterTable
ALTER TABLE "Sku" ADD COLUMN     "sourceSkuId" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "quoteVersionId" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "acceptanceCriteria" TEXT;

-- AlterTable
ALTER TABLE "GuideDemand" ADD COLUMN     "assigneeId" TEXT,
ADD COLUMN     "budgetMinCents" INTEGER,
ADD COLUMN     "confirmedAt" TIMESTAMP(3),
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "deliveryRequirements" TEXT,
ADD COLUMN     "inquirySkuId" TEXT,
ADD COLUMN     "legalRef" TEXT,
ADD COLUMN     "matchedOfferId" TEXT,
ADD COLUMN     "source" "DemandSource" NOT NULL DEFAULT 'PERSONAL',
ADD COLUMN     "status" "DemandStatus" NOT NULL DEFAULT 'NEW',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "buyerId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "DemandEvent" (
    "id" TEXT NOT NULL,
    "demandId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DemandEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Quote" (
    "id" TEXT NOT NULL,
    "demandId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteVersion" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "requestId" UUID NOT NULL,
    "actorId" TEXT NOT NULL,
    "status" "QuoteStatus" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "estimatedCostCents" INTEGER NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'CNY',
    "supplierOfferId" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "offerLabel" TEXT NOT NULL,
    "deliveryKind" "DeliveryKind" NOT NULL,
    "timing" TEXT NOT NULL,
    "acceptanceCriteria" TEXT NOT NULL,
    "limits" TEXT NOT NULL,
    "refundTerms" TEXT NOT NULL,
    "refundPolicyVersion" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "privateSkuId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuoteVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DemandEvent_demandId_createdAt_idx" ON "DemandEvent"("demandId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_demandId_key" ON "Quote"("demandId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersion_requestId_key" ON "QuoteVersion"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersion_privateSkuId_key" ON "QuoteVersion"("privateSkuId");

-- CreateIndex
CREATE INDEX "QuoteVersion_status_createdAt_idx" ON "QuoteVersion"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "QuoteVersion_quoteId_number_key" ON "QuoteVersion"("quoteId", "number");

-- CreateIndex
CREATE INDEX "Sku_sourceSkuId_idx" ON "Sku"("sourceSkuId");

-- CreateIndex
CREATE UNIQUE INDEX "Order_quoteVersionId_key" ON "Order"("quoteVersionId");

-- CreateIndex
CREATE INDEX "GuideDemand_status_updatedAt_idx" ON "GuideDemand"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "GuideDemand_assigneeId_updatedAt_idx" ON "GuideDemand"("assigneeId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "GuideDemand_createdById_requestId_key" ON "GuideDemand"("createdById", "requestId");

-- AddForeignKey
ALTER TABLE "Sku" ADD CONSTRAINT "Sku_sourceSkuId_fkey" FOREIGN KEY ("sourceSkuId") REFERENCES "Sku"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_quoteVersionId_fkey" FOREIGN KEY ("quoteVersionId") REFERENCES "QuoteVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuideDemand" ADD CONSTRAINT "GuideDemand_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuideDemand" ADD CONSTRAINT "GuideDemand_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuideDemand" ADD CONSTRAINT "GuideDemand_inquirySkuId_fkey" FOREIGN KEY ("inquirySkuId") REFERENCES "Sku"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuideDemand" ADD CONSTRAINT "GuideDemand_matchedOfferId_fkey" FOREIGN KEY ("matchedOfferId") REFERENCES "SupplierOffer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemandEvent" ADD CONSTRAINT "DemandEvent_demandId_fkey" FOREIGN KEY ("demandId") REFERENCES "GuideDemand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemandEvent" ADD CONSTRAINT "DemandEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_demandId_fkey" FOREIGN KEY ("demandId") REFERENCES "GuideDemand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_supplierOfferId_fkey" FOREIGN KEY ("supplierOfferId") REFERENCES "SupplierOffer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_privateSkuId_fkey" FOREIGN KEY ("privateSkuId") REFERENCES "Sku"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "Product" ADD COLUMN "isPrivate" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Sku" DROP CONSTRAINT "Sku_price_consistency";
ALTER TABLE "Sku" ADD CONSTRAINT "Sku_price_consistency" CHECK (
  ("priceMode" = 'FIXED' AND "priceCents" IS NOT NULL AND "priceCents" > 0 AND
   (("sourceSkuId" IS NULL AND "billingKind" <> 'PROJECT') OR
    ("sourceSkuId" IS NOT NULL AND "billingKind" = 'PROJECT' AND NOT "saleEnabled")))
  OR ("sourceSkuId" IS NULL AND "priceMode" = 'QUOTE' AND "priceCents" IS NULL AND NOT "saleEnabled")
);

ALTER TABLE "GuideDemand" DROP CONSTRAINT "GuideDemand_business_fields";
UPDATE "GuideDemand" SET "confirmedAt" = "createdAt" WHERE "buyerId" IS NOT NULL;
ALTER TABLE "GuideDemand" ADD CONSTRAINT "GuideDemand_business_fields" CHECK (
  length(trim(description)) BETWEEN 2 AND 1500 AND
  ("budgetMinCents" IS NULL OR "budgetMinCents" BETWEEN 0 AND 1000000000) AND
  ("budgetCents" IS NULL OR "budgetCents" BETWEEN 0 AND 1000000000) AND
  ("budgetMinCents" IS NULL OR "budgetCents" IS NULL OR "budgetMinCents" <= "budgetCents") AND
  (("source" = 'INQUIRY') = ("inquirySkuId" IS NOT NULL)) AND
  (("source" = 'MANUAL' AND "legalRef" IS NOT NULL) OR
   ("source" <> 'MANUAL' AND "legalRef" IS NULL AND "buyerId" IS NOT NULL AND "confirmedAt" IS NOT NULL)) AND
  ("confirmedAt" IS NULL OR "buyerId" IS NOT NULL)
);

CREATE UNIQUE INDEX "QuoteVersion_one_accepted" ON "QuoteVersion" ("quoteId") WHERE status = 'ACCEPTED';
CREATE UNIQUE INDEX "QuoteVersion_one_open" ON "QuoteVersion" ("quoteId") WHERE status IN ('DRAFT', 'SENT');
ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_business_fields" CHECK (
  number > 0 AND "amountCents" BETWEEN 1 AND 1000000000 AND "estimatedCostCents" >= 0 AND
  ("sentAt" IS NULL OR "sentAt" < "expiresAt") AND
  (("sentAt" IS NULL) = ("privateSkuId" IS NULL)) AND
  (status NOT IN ('SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED') OR "sentAt" IS NOT NULL) AND
  ((status = 'ACCEPTED') = ("acceptedAt" IS NOT NULL)) AND
  ("acceptedAt" IS NULL OR "acceptedAt" >= "sentAt" AND "acceptedAt" < "expiresAt")
);

CREATE FUNCTION protect_quote_catalog() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'Product' THEN
    IF OLD."isPrivate" OR (TG_OP = 'UPDATE' AND NEW."isPrivate") THEN
      RAISE EXCEPTION 'Private quotation products are immutable';
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' AND OLD."sourceSkuId" IS NOT NULL THEN
      RAISE EXCEPTION 'Private quotation SKUs are immutable';
    END IF;
    IF TG_OP <> 'DELETE' THEN
      IF (SELECT p."isPrivate" FROM "Product" p WHERE p.id = NEW."productId")
          IS DISTINCT FROM (NEW."sourceSkuId" IS NOT NULL)
          OR (NEW."sourceSkuId" IS NOT NULL AND (NEW."saleEnabled" OR NOT EXISTS (
            SELECT 1 FROM "Sku" s JOIN "Product" p ON p.id = s."productId"
            WHERE s.id = NEW."sourceSkuId" AND NOT p."isPrivate"
          ))) THEN
        RAISE EXCEPTION 'Invalid quotation SKU visibility or source';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Product_protect_quote" BEFORE UPDATE OR DELETE ON "Product"
FOR EACH ROW EXECUTE FUNCTION protect_quote_catalog();
CREATE TRIGGER "Sku_protect_quote" BEFORE INSERT OR UPDATE OR DELETE ON "Sku"
FOR EACH ROW EXECUTE FUNCTION protect_quote_catalog();

CREATE FUNCTION protect_quote_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Quotation history is immutable'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'DRAFT' OR NEW."sentAt" IS NOT NULL THEN RAISE EXCEPTION 'Quotation must begin as a draft'; END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(OLD) - ARRAY['status','sentAt','privateSkuId','acceptedAt','updatedAt']) <>
     (to_jsonb(NEW) - ARRAY['status','sentAt','privateSkuId','acceptedAt','updatedAt'])
     OR NOT ((OLD.status = 'DRAFT' AND NEW.status IN ('SENT', 'WITHDRAWN')) OR
             (OLD.status = 'SENT' AND NEW.status IN ('ACCEPTED', 'REJECTED', 'EXPIRED', 'WITHDRAWN'))) THEN
    RAISE EXCEPTION 'Invalid quotation revision';
  END IF;
  IF NEW.status = 'SENT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM "Sku" s JOIN "Product" p ON p.id = s."productId"
      JOIN "SupplierOffer" so ON so."skuId" = s."sourceSkuId"
      WHERE s.id = NEW."privateSkuId" AND p."isPrivate" AND so.id = NEW."supplierOfferId"
        AND s."priceCents" = NEW."amountCents"
    ) THEN RAISE EXCEPTION 'Quotation requires a matching private SKU'; END IF;
  ELSIF OLD."sentAt" IS DISTINCT FROM NEW."sentAt" OR OLD."privateSkuId" IS DISTINCT FROM NEW."privateSkuId" THEN
    RAISE EXCEPTION 'Quotation issue history is immutable';
  END IF;
  IF NEW.status = 'ACCEPTED' AND NOT EXISTS (SELECT 1 FROM "Order" WHERE "quoteVersionId" = NEW.id) THEN
    RAISE EXCEPTION 'Accepted quotation requires an order';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "QuoteVersion_protect" BEFORE INSERT OR UPDATE OR DELETE ON "QuoteVersion"
FOR EACH ROW EXECUTE FUNCTION protect_quote_version();

CREATE TRIGGER "DemandEvent_immutable" BEFORE UPDATE OR DELETE ON "DemandEvent"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();

CREATE FUNCTION verify_quote_order() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  purchase "Order"%ROWTYPE;
  item "OrderItem"%ROWTYPE;
  private_item BOOLEAN;
BEGIN
  IF TG_TABLE_NAME = 'Order' THEN
    SELECT * INTO purchase FROM "Order" WHERE id = NEW.id;
  ELSE
    SELECT * INTO purchase FROM "Order" WHERE id = NEW."orderId";
  END IF;
  SELECT * INTO item FROM "OrderItem" WHERE "orderId" = purchase.id;
  SELECT p."isPrivate" INTO private_item FROM "Sku" s JOIN "Product" p ON p.id = s."productId" WHERE s.id = item."skuId";
  IF purchase."quoteVersionId" IS NULL THEN
    IF private_item IS TRUE THEN RAISE EXCEPTION 'Private SKU requires its accepted quotation'; END IF;
  ELSIF private_item IS DISTINCT FROM TRUE OR NOT EXISTS (
    SELECT 1 FROM "QuoteVersion" v JOIN "Quote" q ON q.id = v."quoteId"
    JOIN "GuideDemand" d ON d.id = q."demandId"
    WHERE v.id = purchase."quoteVersionId" AND v.status = 'ACCEPTED' AND d.status = 'CONVERTED'
      AND d."buyerId" = purchase."buyerId" AND v."privateSkuId" = item."skuId"
      AND v."amountCents" = purchase."totalCents" AND purchase."totalCents" = item."unitPriceCents"
      AND purchase.currency = v.currency AND item.currency = v.currency AND item.quantity = 1
      AND purchase."expiresAt" <= v."expiresAt" AND purchase."expiresAt" <= item."supplyValidUntil"
      AND item."supplierOfferId" = v."supplierOfferId" AND item."estimatedCostCents" = v."estimatedCostCents"
      AND item.delivery = v.scope AND item."deliveryKind" = v."deliveryKind" AND item.timing = v.timing AND item.limits = v.limits
      AND item."acceptanceCriteria" = v."acceptanceCriteria" AND item."refundTerms" = v."refundTerms"
      AND item."refundPolicyVersion" = v."refundPolicyVersion"
  ) THEN RAISE EXCEPTION 'Quotation and order snapshots must match'; END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "Order_verify_quote" AFTER INSERT ON "Order"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_quote_order();
CREATE CONSTRAINT TRIGGER "OrderItem_verify_quote" AFTER INSERT ON "OrderItem"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_quote_order();
