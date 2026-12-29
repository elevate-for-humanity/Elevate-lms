-- 20260812141502_security_hardening_privileged_rpc_authorization_20260812: record of the migration applied to production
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

-- Targeted authorization hardening for confirmed vulnerable SECURITY DEFINER RPCs.

-- Application state transitions are backend orchestration operations.
REVOKE EXECUTE ON FUNCTION public.advance_application_state(uuid, public.application_state, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.advance_application_state(uuid, public.application_state, jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION public.advance_application_state(uuid, public.application_state, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.advance_application_state(uuid, public.application_state, jsonb, uuid, text) TO service_role;

-- The legacy 3-argument revocation overload trusts a caller supplied actor id; backend only.
REVOKE EXECUTE ON FUNCTION public.revoke_application_access_atomic(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_application_access_atomic(uuid, uuid, text) TO service_role;

-- The newer 2-argument overload performs its own auth.uid()/role gate.
REVOKE EXECUTE ON FUNCTION public.revoke_application_access_atomic(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_application_access_atomic(uuid, text) TO authenticated, service_role;

-- Replace program provisioning with caller-bound authorization.
CREATE OR REPLACE FUNCTION public.provision_additional_program(p_holder_id uuid, p_program_id uuid, p_actor_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_holder RECORD;
  v_program RECORD;
  v_assignment_id UUID;
  v_effective_actor UUID;
  v_jwt_role TEXT := COALESCE(auth.role(), '');
BEGIN
  IF v_jwt_role = 'service_role' THEN
    v_effective_actor := p_actor_id;
  ELSE
    v_effective_actor := auth.uid();
    IF v_effective_actor IS NULL OR p_actor_id IS DISTINCT FROM v_effective_actor THEN
      RETURN jsonb_build_object('success', false, 'error', 'Actor identity mismatch');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = v_effective_actor AND role IN ('admin', 'super_admin')
    ) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Actor lacks provisioning authority');
    END IF;
  END IF;

  SELECT id, status, organization_name INTO v_holder
  FROM public.program_holders WHERE id = p_holder_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Holder not found');
  END IF;
  IF v_holder.status != 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Holder is not active');
  END IF;

  SELECT id, name, is_active INTO v_program
  FROM public.programs WHERE id = p_program_id;
  IF NOT FOUND OR NOT v_program.is_active THEN
    RETURN jsonb_build_object('success', false, 'error', 'Program not found or inactive');
  END IF;

  IF v_jwt_role = 'service_role' AND NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_effective_actor AND role IN ('admin','super_admin')
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Actor lacks provisioning authority');
  END IF;

  INSERT INTO public.program_holder_programs (program_holder_id, program_id, role_in_program, is_primary, status)
  VALUES (p_holder_id, p_program_id, 'owner', false, 'active')
  ON CONFLICT (program_holder_id, program_id)
  DO UPDATE SET status = 'active'
  RETURNING id INTO v_assignment_id;

  INSERT INTO public.admin_audit_events (action, actor_user_id, target_type, target_id, metadata)
  VALUES (
    'program_holder.program_provisioned', v_effective_actor, 'program_holder', p_holder_id,
    jsonb_build_object('program_id', p_program_id, 'program_name', v_program.name, 'assignment_id', v_assignment_id)
  );

  RETURN jsonb_build_object('success', true, 'assignment_id', v_assignment_id);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.provision_additional_program(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.provision_additional_program(uuid,uuid,uuid) TO authenticated, service_role;

-- Course publishing: authenticated trusted content roles or service role only.
CREATE OR REPLACE FUNCTION public.publish_course(p_course_id uuid)
RETURNS public.courses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_course public.courses;
  v_module_count INTEGER;
  v_null_ct_count INTEGER;
  v_gating_count INTEGER;
  v_mod RECORD;
  v_lesson_count INTEGER;
  v_role TEXT;
BEGIN
  IF COALESCE(auth.role(),'') <> 'service_role' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501';
    END IF;
    SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
    IF v_role IS NULL OR v_role NOT IN ('admin','super_admin','program_holder') THEN
      RAISE EXCEPTION 'Publishing role required' USING ERRCODE='42501';
    END IF;
  END IF;

  IF NOT public.course_is_publishable(p_course_id) THEN
    RAISE EXCEPTION 'PUBLISH_BLOCKED: course % needs title, slug, at least one module, and at least one lesson', p_course_id;
  END IF;
  SELECT COUNT(*) INTO v_null_ct_count FROM public.course_lessons WHERE course_id = p_course_id AND lesson_type IS NULL;
  IF v_null_ct_count > 0 THEN
    RAISE EXCEPTION 'PUBLISH_BLOCKED: % lesson(s) have NULL lesson_type', v_null_ct_count;
  END IF;
  FOR v_mod IN SELECT cm.id, cm.title FROM public.course_modules cm WHERE cm.course_id = p_course_id LOOP
    SELECT COUNT(*) INTO v_lesson_count FROM public.course_lessons WHERE module_id = v_mod.id;
    IF v_lesson_count = 0 THEN
      RAISE EXCEPTION 'PUBLISH_BLOCKED: module "%" has no lessons', v_mod.title;
    END IF;
  END LOOP;
  SELECT COUNT(*) INTO v_gating_count FROM public.module_completion_rules WHERE course_id = p_course_id;
  SELECT COUNT(*) INTO v_module_count FROM public.course_modules WHERE course_id = p_course_id;
  IF v_module_count > 1 AND v_gating_count = 0 THEN
    RAISE EXCEPTION 'PUBLISH_BLOCKED: course % has % modules but no module_completion_rules', p_course_id, v_module_count;
  END IF;
  UPDATE public.courses SET status='published', published_at=now(), updated_at=now() WHERE id=p_course_id RETURNING * INTO v_course;
  RETURN v_course;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.publish_course(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_course(uuid) TO authenticated, service_role;

-- Exam reauthorization: staff/admin or service role only.
CREATE OR REPLACE FUNCTION public.reauthorize_exam_if_ready(p_user_id uuid, p_program_id uuid, p_staff_id uuid DEFAULT NULL::uuid)
RETURNS TABLE(success boolean, authorization_id uuid, reason text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_readiness public.exam_readiness_result;
  v_pathway_id uuid;
  v_enrollment_id uuid;
  v_new_auth_id uuid;
  v_role text;
  v_effective_staff uuid;
BEGIN
  IF COALESCE(auth.role(),'') = 'service_role' THEN
    v_effective_staff := p_staff_id;
  ELSE
    IF auth.uid() IS NULL THEN
      RETURN QUERY SELECT false, NULL::uuid, 'Authentication required'::text;
      RETURN;
    END IF;
    SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
    IF v_role IS NULL OR v_role NOT IN ('admin','super_admin','staff') THEN
      RETURN QUERY SELECT false, NULL::uuid, 'Staff/admin authorization required'::text;
      RETURN;
    END IF;
    v_effective_staff := auth.uid();
    IF p_staff_id IS NOT NULL AND p_staff_id IS DISTINCT FROM v_effective_staff THEN
      RETURN QUERY SELECT false, NULL::uuid, 'Staff identity mismatch'::text;
      RETURN;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.exam_authorizations
    WHERE user_id = p_user_id AND program_id = p_program_id AND status NOT IN ('expired','revoked')
  ) THEN
    RETURN QUERY SELECT false, NULL::uuid, 'Active authorization already exists'::text;
    RETURN;
  END IF;

  v_readiness := public.evaluate_exam_readiness(p_user_id, p_program_id);
  IF NOT v_readiness.is_ready THEN
    RETURN QUERY SELECT false, NULL::uuid, format('Not exam ready: %s', array_to_string(v_readiness.failure_reasons, '; '));
    RETURN;
  END IF;

  SELECT id INTO v_pathway_id FROM public.program_certification_pathways
  WHERE program_id = p_program_id AND is_primary = true AND is_active = true LIMIT 1;
  IF v_pathway_id IS NULL THEN
    RETURN QUERY SELECT false, NULL::uuid, 'No active certification pathway configured'::text;
    RETURN;
  END IF;

  SELECT id INTO v_enrollment_id FROM public.program_enrollments
  WHERE user_id = p_user_id AND program_id = p_program_id AND status IN ('active','completed') LIMIT 1;

  INSERT INTO public.exam_authorizations (
    user_id, program_id, enrollment_id, pathway_id, status, authorized_at, expires_at, notes
  ) VALUES (
    p_user_id, p_program_id, v_enrollment_id, v_pathway_id, 'authorized', now(), now() + interval '180 days',
    format('Re-authorized%s: avg %s%%, min %s%%, %s/%s checkpoints. Fresh eval %s.',
      CASE WHEN v_effective_staff IS NOT NULL THEN ' by staff (' || v_effective_staff::text || ')' ELSE '' END,
      v_readiness.avg_checkpoint_score, v_readiness.min_checkpoint_score,
      v_readiness.checkpoints_passed, v_readiness.checkpoints_total, to_char(now(), 'YYYY-MM-DD HH24:MI'))
  ) RETURNING id INTO v_new_auth_id;

  RETURN QUERY SELECT true, v_new_auth_id, format('Re-authorized. Expires %s.', to_char(now() + interval '180 days', 'YYYY-MM-DD'));
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.reauthorize_exam_if_ready(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reauthorize_exam_if_ready(uuid,uuid,uuid) TO authenticated, service_role;

-- Prevent profile/email enumeration from untrusted clients. Keep service role only.
REVOKE EXECUTE ON FUNCTION public.get_user_id_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_id_by_email(text) TO service_role;
