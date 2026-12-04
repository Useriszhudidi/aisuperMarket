-- CreateTable
CREATE TABLE "ProcurementSpend" (
    "id" TEXT NOT NULL,
    "procurementId" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "externalOrderRef" TEXT NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL,
    "exception" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcurementSpend_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProcurementSpend_procurementId_exception_createdAt_idx" ON "ProcurementSpend"("procurementId", "exception", "createdAt");

-- CreateIndex
CREATE INDEX "ProcurementSpend_attemptId_idx" ON "ProcurementSpend"("attemptId");

-- CreateIndex
CREATE UNIQUE INDEX "ProcurementSpend_supplierId_externalOrderRef_simulated_key" ON "ProcurementSpend"("supplierId", "externalOrderRef", "simulated");

-- AddForeignKey
ALTER TABLE "ProcurementSpend" ADD CONSTRAINT "ProcurementSpend_procurementId_fkey" FOREIGN KEY ("procurementId") REFERENCES "Procurement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcurementSpend" ADD CONSTRAINT "ProcurementSpend_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "ProcurementAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcurementSpend" ADD CONSTRAINT "ProcurementSpend_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcurementSpend" ADD CONSTRAINT "ProcurementSpend_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "ProcurementSpend" ADD CONSTRAINT "ProcurementSpend_nonnegative" CHECK ("amountCents" >= 0);

CREATE FUNCTION protect_procurement_spend() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Procurement expense ledger is immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "ProcurementAttempt" a WHERE a.id = NEW."attemptId" AND
      a."procurementId" = NEW."procurementId" AND a."supplierId" = NEW."supplierId" AND a.simulated = NEW.simulated
      AND NOT a."selfFulfilled"
  ) THEN RAISE EXCEPTION 'Expense does not match its procurement intent' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ProcurementSpend_protect" BEFORE INSERT OR UPDATE OR DELETE ON "ProcurementSpend"
FOR EACH ROW EXECUTE FUNCTION protect_procurement_spend();
