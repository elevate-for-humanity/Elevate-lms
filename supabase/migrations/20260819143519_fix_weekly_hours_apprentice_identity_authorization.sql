-- 20260819143519_fix_weekly_hours_apprentice_identity_authorization: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.get_weekly_hours(p_apprentice_id uuid, p_week_ending date)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'private', 'auth'
AS $$
DECLARE
  v_total numeric;
  v_user_id uuid;
BEGIN
  SELECT a.user_id
    INTO v_user_id
  FROM public.apprentices a
  WHERE a.id = p_apprentice_id;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Apprentice identity not found' USING errcode='P0002';
  END IF;

  PERFORM private.assert_self_or_educator(v_user_id);

  SELECT coalesce(sum(pe.hours_worked), 0)
    INTO v_total
  FROM public.progress_entries pe
  WHERE pe.apprentice_id = p_apprentice_id
    AND pe.week_ending = p_week_ending
    AND pe.clock_out_at IS NOT NULL;

  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.get_weekly_hours(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_weekly_hours(uuid, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_weekly_hours(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_weekly_hours(uuid, date) TO service_role;
