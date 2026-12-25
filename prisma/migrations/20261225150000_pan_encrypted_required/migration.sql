-- The encrypted PAN and its hash become required, and "pan" optional, so a
-- later release can stop writing it and drop it (runbook section 2). The app
-- writes all three, so it works before and after this migration.
--
-- Fails, changing nothing, if any client has no encrypted PAN yet.

-- AlterTable
ALTER TABLE "clients" ALTER COLUMN "pan" DROP NOT NULL,
ALTER COLUMN "panEncrypted" SET NOT NULL,
ALTER COLUMN "panHash" SET NOT NULL;
