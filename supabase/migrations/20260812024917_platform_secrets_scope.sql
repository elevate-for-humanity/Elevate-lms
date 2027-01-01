-- 20260812024917_platform_secrets_scope: record of the migration applied to production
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

ALTER TABLE public.platform_secrets
  ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'runtime';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.platform_secrets'::regclass
      AND conname = 'platform_secrets_scope_check'
  ) THEN
    ALTER TABLE public.platform_secrets
      ADD CONSTRAINT platform_secrets_scope_check
      CHECK (scope IN ('runtime', 'build', 'unused'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_platform_secrets_scope
  ON public.platform_secrets(scope);

COMMENT ON COLUMN public.platform_secrets.scope IS
  'Dev Studio secret lifecycle scope: runtime values hydrate process.env; build and unused values do not.';
