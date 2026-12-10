-- The site signs the approved v2 document. The retired v1 signature cannot
-- authorize teaching. Keep the caller's RLS, enrollment and cohort rules intact.
-- The existing public version policy does not by itself provide SQL privileges.
GRANT SELECT (agreement_type, version, current_version, is_current, document_hash)
  ON public.agreement_versions TO authenticated;

CREATE OR REPLACE FUNCTION rpc_private.assigned_educator_course_read(p_course uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.instructor_assignments a
    JOIN public.profiles p ON p.id = a.instructor_id
    WHERE a.instructor_id = (SELECT auth.uid()) AND a.course_id = p_course AND a.active
      AND p.role IN ('instructor', 'program_holder') AND p.is_active IS TRUE
      AND NOT coalesce(p.suspended, false)
      AND (p_course <> 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201'::uuid OR EXISTS (
        SELECT 1
        FROM public.instructor_curriculum_licenses lic
        JOIN public.agreement_versions v
          ON v.agreement_type::text = lic.agreement_type AND v.is_current
          AND v.version = lic.agreement_version
          AND v.current_version = lic.agreement_version
          AND v.document_hash = lic.agreement_hash
        JOIN public.license_agreement_acceptances acc
          ON acc.user_id = lic.user_id AND acc.agreement_type::text = lic.agreement_type
          AND acc.document_version = lic.agreement_version
          AND acc.id::text = lic.signature_receipt->>'acceptanceId'
        WHERE lic.user_id = a.instructor_id AND lic.status = 'active' AND lic.revoked_at IS NULL
          AND lic.agreement_type = 'instructor_curriculum_ip'
          AND lic.agreement_version = '2.0'
          AND lic.agreement_hash = 'd969dfd31f8f9ddd4de610ecd2e3e559113eb6446558fae35e45936964a4a926'
      ))
  )
$$;
REVOKE ALL ON FUNCTION rpc_private.assigned_educator_course_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_private.assigned_educator_course_read(uuid) TO authenticated, service_role;

-- Teaching assignments grant a view of the book, never a learner response.
-- The invoker save RPC and direct INSERT/UPDATE policies use this same check.
CREATE OR REPLACE FUNCTION public.can_edit_digital_workbook(p_workbook_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.digital_workbooks w
    WHERE w.id = p_workbook_id AND w.is_active AND (
      EXISTS (
        SELECT 1 FROM public.program_enrollments e
        WHERE coalesce(e.user_id, e.student_id) = (SELECT auth.uid())
          AND e.program_id = w.program_id AND e.revoked_at IS NULL
          AND e.status IN ('active', 'enrolled', 'in_progress', 'confirmed', 'completed')
      )
      OR rpc_private.workbook_purchase_access(w.id)
    )
  )
$$;
REVOKE ALL ON FUNCTION public.can_edit_digital_workbook(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_edit_digital_workbook(uuid) TO authenticated, service_role;
