-- 20261105155207_paris_bounded_context_retry_contract: record of the migration applied to production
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

-- Reconcile PARIS's existing bounded context-recovery policy with its live
-- attempt counter. Preserve the two-attempt default and require an explicit
-- recovery history marker for a third attempt on SOURCE-FREE repairs only.
-- No job records, attempts, retry states, worker leases or owner pauses changed.
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.paris_code_repairs
  DROP CONSTRAINT paris_code_repairs_attempt_count_check,
  ADD CONSTRAINT paris_code_repairs_attempt_count_check CHECK (
    attempt_count BETWEEN 0 AND 2
    OR (
      attempt_count = 3
      AND source_job_id IS NULL
      AND (
        attempt_history @> '[{"retryReason":"bounded-cpu-edit-recovery"}]'::jsonb
        OR attempt_history @> '[{"retryReason":"bounded-context-budget-recovery"}]'::jsonb
      )
    )
  );
