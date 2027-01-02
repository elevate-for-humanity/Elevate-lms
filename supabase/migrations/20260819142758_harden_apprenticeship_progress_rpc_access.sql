-- 20260819142758_harden_apprenticeship_progress_rpc_access: record of the migration applied to production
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

DO $$
BEGIN
  IF to_regprocedure('public.calculate_apprentice_progress_internal(uuid)') IS NULL
     AND to_regprocedure('public.calculate_apprentice_progress(uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.calculate_apprentice_progress(uuid)
      RENAME TO calculate_apprentice_progress_internal;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.calculate_apprentice_progress_internal(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.calculate_apprentice_progress_internal(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.calculate_apprentice_progress_internal(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_apprentice_progress_internal(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.calculate_apprentice_progress(apprentice_id uuid)
RETURNS TABLE(
  ojt_percent numeric,
  rti_percent numeric,
  overall_percent numeric,
  estimated_completion date
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'private', 'auth'
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  SELECT ra.user_id
    INTO v_user_id
  FROM public.rapids_apprentices ra
  WHERE ra.id = apprentice_id;

  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM private.assert_self_or_educator(v_user_id);

  RETURN QUERY
  SELECT *
  FROM public.calculate_apprentice_progress_internal(apprentice_id);
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_apprentice_progress(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.calculate_apprentice_progress(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.calculate_apprentice_progress(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_apprentice_progress(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.check_can_match_apprentice(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.check_can_match_apprentice(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.check_can_match_apprentice(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.check_can_match_apprentice(uuid, uuid) TO service_role;
