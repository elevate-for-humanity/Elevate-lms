-- 20260822033744_open_badges_enable_flag: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

ALTER TABLE credentials
  ADD COLUMN IF NOT EXISTS open_badges_enabled BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_credentials_open_badges_enabled
  ON credentials(open_badges_enabled)
  WHERE open_badges_enabled = true;

COMMENT ON COLUMN credentials.open_badges_enabled IS
  'Explicit opt-in for native Elevate Open Badges 3.0 issuance. External credentials must remain false.';
