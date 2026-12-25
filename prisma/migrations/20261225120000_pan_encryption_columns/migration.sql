-- Columns for the encrypted PAN and its keyed hash: the expand step
-- (docs/engineering/runbook.md section 2). Additive only. Nothing writes them
-- yet, so they are nullable, and "pan" is unchanged.

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "panEncrypted" TEXT,
ADD COLUMN     "panHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "clients_panHash_key" ON "clients"("panHash");
