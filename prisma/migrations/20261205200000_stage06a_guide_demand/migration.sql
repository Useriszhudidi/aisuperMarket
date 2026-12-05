-- CreateTable
CREATE TABLE "GuideDemand" (
    "id" TEXT NOT NULL,
    "buyerId" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "budgetCents" INTEGER,
    "scenario" TEXT,
    "deliveryKind" "DeliveryKind",
    "restrictions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuideDemand_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GuideDemand_buyerId_createdAt_idx" ON "GuideDemand"("buyerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GuideDemand_buyerId_requestId_key" ON "GuideDemand"("buyerId", "requestId");

-- AddForeignKey
ALTER TABLE "GuideDemand" ADD CONSTRAINT "GuideDemand_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "GuideDemand" ADD CONSTRAINT "GuideDemand_business_fields" CHECK (
  length(trim(description)) BETWEEN 2 AND 240 AND
  ("budgetCents" IS NULL OR "budgetCents" BETWEEN 0 AND 1000000000)
);
