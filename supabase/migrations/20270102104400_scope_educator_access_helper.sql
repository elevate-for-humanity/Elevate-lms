-- Scope educator access to learners they actually serve. This shared helper is
-- used by progress, lesson-access, enrollment-access, and module-unlock RPCs.
CREATE OR REPLACE FUNCTION private.assert_self_or_educator(p_target uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE v_actor uuid := auth.uid(); v_role text;
BEGIN
 IF auth.role() = 'service_role' THEN RETURN; END IF;
 IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required' USING errcode='42501'; END IF;
 IF v_actor = p_target THEN RETURN; END IF;
 SELECT lower(coalesce(role,'')) INTO v_role FROM public.profiles WHERE id=v_actor;
 IF v_role IN ('admin','super_admin','staff') THEN RETURN; END IF;
 IF v_role='instructor' AND EXISTS (SELECT 1 FROM public.program_instructors pi JOIN public.program_enrollments pe ON pe.program_id=pi.program_id WHERE pi.instructor_id=v_actor AND pe.user_id=p_target AND pe.status IN ('active','enrolled','in_progress','completed','confirmed')) THEN RETURN; END IF;
 IF v_role IN ('org_admin','provider_admin') AND EXISTS (SELECT 1 FROM public.organization_users ou JOIN public.program_enrollments pe ON pe.organization_id=ou.organization_id WHERE ou.user_id=v_actor AND ou.status='active' AND ou.role IN ('org_owner','org_admin') AND pe.user_id=p_target) THEN RETURN; END IF;
 IF v_role='program_holder' AND EXISTS (SELECT 1 FROM public.program_holders ph JOIN public.program_enrollments pe ON pe.program_holder_id=ph.id WHERE ph.user_id=v_actor AND ph.status='active' AND pe.user_id=p_target) THEN RETURN; END IF;
 RAISE EXCEPTION 'Not authorized for requested user' USING errcode='42501';
END;$function$;

CREATE OR REPLACE FUNCTION public.get_weekly_hours(p_apprentice_id uuid, p_week_ending date)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_total DECIMAL;
BEGIN
  SELECT COALESCE(SUM(hours_worked), 0) INTO v_total
  FROM progress_entries
  WHERE apprentice_id = p_apprentice_id
    AND week_ending = p_week_ending
    AND clock_out_at IS NOT NULL;
  
  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.calculate_student_risk_status(p_student_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'public', 'rpc_private'
AS $function$SELECT rpc_private.calculate_student_risk_status($1)$function$;

CREATE OR REPLACE FUNCTION public.get_user_document_requirements(p_user_id uuid)
 RETURNS TABLE(document_type text, is_required boolean, description text, instructions text, has_uploaded boolean, upload_status text)
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'public', 'rpc_private'
AS $function$SELECT * FROM rpc_private.get_user_document_requirements($1)$function$;
