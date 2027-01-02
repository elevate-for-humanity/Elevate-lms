-- 20260819114752_enterprise_p0_rpc_privilege_hardening_batch2_20260819: record of the migration applied to production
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

-- Enterprise P0/P1 privilege hardening, batch 2.
-- Lock server/trigger-owned mutation RPCs to service_role.

REVOKE ALL ON FUNCTION public.advance_enrollment_state(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.advance_enrollment_state(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.advance_to_next_step(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.advance_to_next_step(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.generate_enrollment_steps(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_enrollment_steps(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.increment_slot_booked_count(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_slot_booked_count(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.decrement_slot_booked_count(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decrement_slot_booked_count(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.promote_to_course_lessons(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.promote_to_course_lessons(text) TO service_role;

REVOKE ALL ON FUNCTION public.record_application_state_event(uuid, public.application_state, public.application_state, uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_application_state_event(uuid, public.application_state, public.application_state, uuid, text, jsonb, text) TO service_role;

REVOKE ALL ON FUNCTION public.snapshot_course_version(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.snapshot_course_version(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.log_ferpa_access(uuid, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_ferpa_access(uuid, uuid, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.log_tax_audit_event(character varying, text, character varying, uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_tax_audit_event(character varying, text, character varying, uuid, jsonb, jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_onboarding_step(p_user_id uuid, p_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.onboarding_progress (
    user_id, role, agreements_completed, agreements_completed_at, updated_at
  ) VALUES (
    p_user_id, p_role, true, now(), now()
  )
  ON CONFLICT (user_id) DO UPDATE
  SET agreements_completed = true,
      agreements_completed_at = COALESCE(public.onboarding_progress.agreements_completed_at, now()),
      updated_at = now();
END;
$function$;

REVOKE ALL ON FUNCTION public.complete_onboarding_step(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_onboarding_step(uuid, text) TO authenticated, service_role;
