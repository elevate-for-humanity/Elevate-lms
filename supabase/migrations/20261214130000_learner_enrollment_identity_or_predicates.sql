-- Learner enrollment identity: OR predicates, never COALESCE precedence.
--
-- Defect (found Dec 14, 2026, Kimberly Pritchett save-path investigation):
-- program_enrollments carries TWO learner identity columns, user_id and
-- student_id. Every application-side resolver reads them with OR semantics
-- (`.or(user_id.eq.<uid>,student_id.eq.<uid>)` — see
-- lib/enrollment/resolve-course-enrollment.ts,
-- lib/enrollments/getUserEnrollments.ts, and the orientation server action
-- in apps/lms/app/lms/(app)/orientation/actions.ts). The database-side
-- learner-access predicates below instead used
-- COALESCE(user_id, student_id) = auth.uid(), which treats a non-null
-- user_id as authoritative: a row whose user_id holds a stale or foreign
-- id while student_id holds the learner's real id is INVISIBLE to every
-- session/RLS read and REJECTED by the workbook write gate, even though
-- the learner is genuinely enrolled and every admin-client read reports
-- the enrollment active. For such a learner:
--   * the dashboard enrollment list (session read) omits the enrollment;
--   * the orientation acknowledgement's session verification read finds
--     no enrollment and refuses the save;
--   * the lesson workbook renders read-only (can_edit_digital_workbook
--     false) and the save RPC's RLS check rejects response writes.
-- The fix restates the three learner-access predicates with the same OR
-- semantics the application already uses. OR matching only ever matches
-- when the caller IS one of the two recorded identities for the row, so
-- no learner gains access to another learner's enrollment. No data is
-- rewritten; rows with divergent user_id/student_id become readable by
-- their actual learner again.
--
-- Bodies below are copied verbatim from their latest definitions
-- (20261212070000 for rpc_private.workbook_program_access,
-- 20261210151333 for public.can_edit_digital_workbook,
-- 20260824173000 for the owner-read policy) with only the identity
-- predicate changed.

-- 1. Learner SELECT policy on program_enrollments (was: COALESCE).
DROP POLICY IF EXISTS program_enrollments_owner_read ON public.program_enrollments;
CREATE POLICY program_enrollments_owner_read
ON public.program_enrollments
FOR SELECT
TO authenticated
USING ((SELECT auth.uid()) = user_id OR (SELECT auth.uid()) = student_id);

-- The February learner-read policy ("Users can view own program
-- enrollments", 20260201000005) predates the dual-key enrollment shape and
-- matches user_id only. Permissive SELECT policies union, so leaving it in
-- place would keep a single-key policy beside the canonical one. The
-- owner-read policy above is the canonical learner read policy (see
-- 20260824173000, which owns the learner SELECT policy); drop the legacy
-- duplicate. This removes no access: the OR predicate is a superset of
-- the legacy user_id-only predicate.
DROP POLICY IF EXISTS "Users can view own program enrollments" ON public.program_enrollments;

-- 2. Workbook access helper behind the digital_workbook_responses RLS
-- policies and public.can_access_digital_workbook (was: COALESCE in the
-- program_enrollments branch; instructor and holder branches unchanged).
CREATE OR REPLACE FUNCTION rpc_private.workbook_program_access(p_program uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
 SELECT EXISTS(SELECT 1 FROM public.program_enrollments e
 WHERE (e.user_id=(SELECT auth.uid()) OR e.student_id=(SELECT auth.uid())) AND e.program_id=p_program
 AND e.revoked_at IS NULL AND e.status IN ('active','enrolled','in_progress','confirmed','completed'))
 OR EXISTS(SELECT 1 FROM public.instructor_assignments a JOIN public.courses c ON c.id=a.course_id
 WHERE a.instructor_id=(SELECT auth.uid()) AND a.active AND c.program_id=p_program
 AND c.is_active AND c.status='published' AND rpc_private.assigned_educator_course_read(c.id))
 OR rpc_private.holder_program_workbook_read(p_program)
$$;

-- 3. Workbook write gate used by the lesson page (read-only decision) and
-- by the digital_workbook_responses INSERT/UPDATE policies that the
-- SECURITY INVOKER save RPC runs under (was: COALESCE in the
-- program_enrollments branch; store-purchase branch unchanged).
CREATE OR REPLACE FUNCTION public.can_edit_digital_workbook(p_workbook_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.digital_workbooks w
    WHERE w.id = p_workbook_id AND w.is_active AND (
      EXISTS (
        SELECT 1 FROM public.program_enrollments e
        WHERE (e.user_id = (SELECT auth.uid()) OR e.student_id = (SELECT auth.uid()))
          AND e.program_id = w.program_id AND e.revoked_at IS NULL
          AND e.status IN ('active', 'enrolled', 'in_progress', 'confirmed', 'completed')
      )
      OR rpc_private.workbook_purchase_access(w.id)
    )
  )
$$;
REVOKE ALL ON FUNCTION public.can_edit_digital_workbook(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_edit_digital_workbook(uuid) TO authenticated, service_role;
