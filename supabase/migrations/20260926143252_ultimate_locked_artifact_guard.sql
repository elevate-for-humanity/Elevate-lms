-- 20260926143252_ultimate_locked_artifact_guard: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.guard_ultimate_locked_artifact_version()
RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE current_locked boolean;
BEGIN
  SELECT v.locked INTO current_locked
  FROM public.ultimate_artifact_versions v
  WHERE v.artifact_id=NEW.artifact_id
  ORDER BY v.version DESC LIMIT 1;
  IF coalesce(current_locked,false) THEN
    RAISE EXCEPTION 'ULTIMATE_ARTIFACT_LOCKED';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ultimate_guard_locked_artifact_version ON public.ultimate_artifact_versions;
CREATE TRIGGER ultimate_guard_locked_artifact_version
BEFORE INSERT ON public.ultimate_artifact_versions
FOR EACH ROW EXECUTE FUNCTION public.guard_ultimate_locked_artifact_version();
