-- 20261107044208_remove_indefinite_course_job_timestamp_holds: record of the migration applied to production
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

-- Never use infinite scheduling timestamps to park Course Builder jobs.
-- Worker claim still enforces owner pause, role sequence, leases and approvals.
CREATE OR REPLACE FUNCTION public.normalize_ultimate_job_availability()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'queued'
     AND (NEW.available_at IS NULL OR NEW.available_at = 'infinity'::timestamptz) THEN
    NEW.available_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS normalize_ultimate_job_availability ON public.ultimate_build_jobs;
CREATE TRIGGER normalize_ultimate_job_availability
BEFORE INSERT OR UPDATE OF status, available_at ON public.ultimate_build_jobs
FOR EACH ROW EXECUTE FUNCTION public.normalize_ultimate_job_availability();
UPDATE public.ultimate_build_jobs
SET available_at = clock_timestamp(), updated_at=clock_timestamp()
WHERE status='queued' AND (available_at IS NULL OR available_at='infinity'::timestamptz)
  AND lease_owner IS NULL AND (lease_expires_at IS NULL OR lease_expires_at < clock_timestamp())
  AND external_execution_id IS NULL;
