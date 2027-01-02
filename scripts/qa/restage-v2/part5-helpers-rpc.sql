BEGIN;
-- ===========================================================================
-- PART C — Access helpers and the save RPC
-- ===========================================================================

-- rpc_private.workbook_program_access — M1 form (verbatim apart from
-- CREATE OR REPLACE), the enrollment branch.
-- LINEAGE / DELTA: production later extended this function twice —
-- 20261118212718 added an instructor branch, 20261212070000 added a
-- program-holder branch, and 20261214130000 restated the enrollment
-- identity predicate with OR semantics (that final body is reproduced in
-- STAGING-NOTES.md's prerequisite register). The current production body
-- cannot be created in QA today: it calls
-- rpc_private.assigned_educator_course_read(uuid) and
-- rpc_private.holder_program_workbook_read(uuid), whose bodies read
-- tables that are not staged in QA (see header). The M1 enrollment form
-- below is exactly what the Bookkeeping student flow exercises: an
-- enrolled learner reading and saving their own workbook. Stage the
-- current production body only after the prerequisite tables and helper
-- functions listed in STAGING-NOTES.md are staged.
CREATE OR REPLACE FUNCTION rpc_private.workbook_program_access(p_program uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.program_enrollments e
  WHERE coalesce(e.user_id,e.student_id)=(SELECT auth.uid()) AND e.program_id=p_program
  AND e.revoked_at IS NULL AND e.status IN ('active','enrolled','in_progress','confirmed','completed'))
$$;

-- rpc_private.workbook_admin_read — M1 form (verbatim apart from
-- CREATE OR REPLACE); never amended in any later migration.
-- Dependency: security_private.privileged_session_mfa_satisfied() —
-- already present in QA (created by
-- scripts/qa/bootstrap-core-read-policies-20261119.sql).
CREATE OR REPLACE FUNCTION rpc_private.workbook_admin_read() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT security_private.privileged_session_mfa_satisfied() AND EXISTS(
  SELECT 1 FROM public.profiles p WHERE p.id=(SELECT auth.uid()) AND p.role IN ('admin','super_admin'))
$$;
REVOKE ALL ON FUNCTION rpc_private.workbook_program_access(uuid),rpc_private.workbook_admin_read() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION rpc_private.workbook_program_access(uuid),rpc_private.workbook_admin_read() TO authenticated,service_role;

-- public.can_edit_digital_workbook — S1 form (verbatim), the QA
-- definition of the workbook write gate.
-- LINEAGE / DELTA: production defines this function in M2
-- (20261028022303), restates it in 20261210151333 and again in
-- 20261214130000 (OR identity predicates). Every production form calls
-- rpc_private.workbook_purchase_access(uuid), which reads
-- public.products, public.user_entitlements and public.store_orders —
-- none staged in QA — so no production form can be created in QA today.
-- The S1 form below checks the same enrollment conditions the QA
-- contract's policies use and is the gate the QA workbook policies in
-- Part D were written against. Stage the 20261214130000 production body
-- (reproduced in STAGING-NOTES.md) only after the store tables and
-- rpc_private.workbook_purchase_access are staged.
CREATE OR REPLACE FUNCTION public.can_edit_digital_workbook(p_workbook_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $function$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.digital_workbooks w
    JOIN public.program_enrollments pe ON pe.program_id=w.program_id
    WHERE w.id=p_workbook_id AND COALESCE(pe.user_id,pe.student_id)=auth.uid()
      AND lower(COALESCE(pe.status,'')) IN ('active','enrolled','in_progress','confirmed')
      AND lower(COALESCE(pe.payment_status,'')) IN ('paid','paid_in_full')
      AND pe.approved_at IS NOT NULL
      AND pe.approved_by IS NOT NULL
      AND pe.access_granted_at IS NOT NULL
      AND lower(COALESCE(pe.access_status,'')) IN ('active','granted')
      AND pe.revoked_at IS NULL
      AND pe.cancelled_at IS NULL
      AND pe.suspended_at IS NULL
      AND pe.refunded_at IS NULL
  );
$function$;
REVOKE ALL ON FUNCTION public.can_edit_digital_workbook(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_edit_digital_workbook(uuid) TO authenticated;

-- public.save_digital_workbook_section — M1 form (verbatim apart from
-- CREATE OR REPLACE). Never amended by any later migration (repo-wide
-- search: the founding migration is the only migration that defines it);
-- the S1 copy carries the identical body.
-- Optimistic locking prevents a second device/tab overwriting newer answers.
CREATE OR REPLACE FUNCTION public.save_digital_workbook_section(
 p_section_id uuid,p_answers jsonb,p_reviewed boolean,p_expected_version integer
) RETURNS SETOF public.digital_workbook_responses
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE='42501'; END IF;
 IF p_expected_version<0 OR p_expected_version IS NULL THEN RAISE EXCEPTION 'INVALID_VERSION' USING ERRCODE='22023'; END IF;
 IF p_expected_version=0 THEN
  RETURN QUERY INSERT INTO public.digital_workbook_responses(user_id,section_id,answers,reviewed)
   VALUES(auth.uid(),p_section_id,p_answers,p_reviewed)
   ON CONFLICT(user_id,section_id) DO NOTHING RETURNING *;
 ELSE
  RETURN QUERY UPDATE public.digital_workbook_responses SET answers=p_answers,reviewed=p_reviewed,
   version=version+1,updated_at=now()
   WHERE user_id=auth.uid() AND section_id=p_section_id AND version=p_expected_version RETURNING *;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'WORKBOOK_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.save_digital_workbook_section(uuid,jsonb,boolean,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_digital_workbook_section(uuid,jsonb,boolean,integer) TO authenticated;

COMMIT;
