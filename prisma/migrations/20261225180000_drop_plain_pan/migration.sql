-- Contract step (runbook section 2): "pan" is replaced by "panEncrypted" and
-- "panHash", both required since 20261225150000. Its unique index and format
-- CHECK go with it. Cannot be undone except from a backup.
--
-- Approve for production only once the release that stops using the column is
-- live: earlier code still selects it.

-- AlterTable
ALTER TABLE "clients" DROP COLUMN "pan";
