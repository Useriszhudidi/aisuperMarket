-- CreateEnum
CREATE TYPE "CustomerUse" AS ENUM ('PERSONAL', 'BUSINESS');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isDemo" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CustomerOperations" (
    "customerId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "purpose" "CustomerUse",
    "nextFollowupAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerOperations_pkey" PRIMARY KEY ("customerId")
);

-- CreateTable
CREATE TABLE "CustomerFollowup" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "note" TEXT NOT NULL,
    "requestDigest" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerFollowup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomerOperations_ownerId_nextFollowupAt_idx" ON "CustomerOperations"("ownerId", "nextFollowupAt");

-- CreateIndex
CREATE INDEX "CustomerFollowup_customerId_createdAt_idx" ON "CustomerFollowup"("customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerFollowup_customerId_requestId_key" ON "CustomerFollowup"("customerId", "requestId");

-- AddForeignKey
ALTER TABLE "CustomerOperations" ADD CONSTRAINT "CustomerOperations_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerOperations" ADD CONSTRAINT "CustomerOperations_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerFollowup" ADD CONSTRAINT "CustomerFollowup_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerOperations"("customerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerFollowup" ADD CONSTRAINT "CustomerFollowup_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "CustomerFollowup" ADD CONSTRAINT "CustomerFollowup_note_length" CHECK (length(trim(note)) BETWEEN 2 AND 800);
CREATE TRIGGER "CustomerFollowup_immutable" BEFORE UPDATE OR DELETE ON "CustomerFollowup"
FOR EACH ROW EXECUTE FUNCTION protect_aftercare_history();
