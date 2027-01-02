-- 20260809174626_fix_application_submission_trigger: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.log_application_submission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO pg_catalog, public
AS $$
BEGIN
  INSERT INTO public.application_access_logs (
    application_id,
    action,
    ip_address,
    user_agent,
    metadata
  )
  VALUES (
    NEW.id,
    'submission_created',
    NEW.submission_ip::inet,
    NEW.submission_user_agent,
    jsonb_build_object(
      'request_fingerprint', NEW.request_fingerprint,
      'status', NEW.status,
      'program', COALESCE(NULLIF(NEW.program_slug, ''), NEW.program_interest)
    )
  );

  RETURN NEW;
END;
$$;
