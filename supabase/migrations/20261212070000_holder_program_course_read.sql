-- Elizabeth, 2026-12-12: program holders can see the syllabus and open the
-- courses to see what learners and apprentices see.
--
-- Root cause: lesson reads for a program_holder profile required an
-- instructor_assignments row (assigned_educator_lesson_read) or a learner
-- course enrollment. Only 1 of 26 holders had an assignment, so every other
-- holder opening their program's published course got an empty lesson list.
-- A holder's program linkage (program_holder_programs) is the authorization:
-- read-only, published+active courses of their own programs only, never
-- another holder's program, never learner credit or progress writes.
-- The HVAC EPA 608 curriculum-license gate is preserved exactly as in
-- assigned_educator_course_read: holding the HVAC program does not bypass
-- the signed instructor curriculum license for that course.
CREATE OR REPLACE FUNCTION rpc_private.holder_program_course_read(p_course uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(
  SELECT 1
  FROM public.courses c
  JOIN public.program_holder_programs php
    ON php.program_id = c.program_id
    OR EXISTS(SELECT 1 FROM public.program_courses pc
              WHERE pc.program_id = php.program_id AND pc.course_id = c.id)
  JOIN public.program_holders h ON h.id = php.program_holder_id
  WHERE c.id = p_course AND c.is_active AND c.status = 'published'
    AND php.status = 'active'
    AND h.user_id = (SELECT auth.uid())
    AND h.status IN ('active', 'approved', 'approved_pending_mou')
    AND (p_course <> 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201'::uuid OR EXISTS(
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
      WHERE lic.user_id = (SELECT auth.uid()) AND lic.status = 'active' AND lic.revoked_at IS NULL
        AND lic.agreement_type = 'instructor_curriculum_ip'
        AND lic.agreement_version = '2.0'
        AND lic.agreement_hash = 'd969dfd31f8f9ddd4de610ecd2e3e559113eb6446558fae35e45936964a4a926'
    ))
 )
$$;
REVOKE ALL ON FUNCTION rpc_private.holder_program_course_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_private.holder_program_course_read(uuid) TO authenticated, service_role;

-- Internal lookup avoids recursive lesson RLS. Always scoped to the current
-- authenticated holder and to published lessons of published courses.
CREATE OR REPLACE FUNCTION rpc_private.holder_program_lesson_read(p_lesson uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(
  SELECT 1 FROM public.course_lessons l
  WHERE l.id = p_lesson AND l.is_published AND l.status = 'published'
    AND rpc_private.holder_program_course_read(l.course_id)
 )
$$;
REVOKE ALL ON FUNCTION rpc_private.holder_program_lesson_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_private.holder_program_lesson_read(uuid) TO authenticated, service_role;

ALTER POLICY holder_lesson_enrollment_required ON public.course_lessons USING (
 rpc_private.assigned_educator_lesson_read(id)
 OR rpc_private.holder_program_lesson_read(id)
 OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=(SELECT auth.uid()) AND role='program_holder')
 OR EXISTS(SELECT 1 FROM public.course_enrollments e WHERE e.student_id=(SELECT auth.uid())
 AND e.course_id=course_lessons.course_id AND e.status IN ('active','enrolled','in_progress','completed'))
);
ALTER POLICY paced_lesson_select ON public.course_lessons USING (
 rpc_private.assigned_educator_lesson_read(id)
 OR rpc_private.holder_program_lesson_read(id)
 OR rpc_private.paced_lesson_access((SELECT auth.uid()),id)
);

-- Authorize only currently assigned holders. Resolve the HVAC program in the
-- database and reuse the course gate so the license requirement also applies to workbook reads.
CREATE OR REPLACE FUNCTION rpc_private.holder_program_workbook_read(p_program uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(
  SELECT 1
  FROM public.program_holder_programs php
  JOIN public.program_holders h ON h.id = php.program_holder_id
  JOIN public.programs p ON p.id = php.program_id
  WHERE php.program_id = p_program AND php.status = 'active'
    AND h.user_id = (SELECT auth.uid())
    AND h.status IN ('active', 'approved', 'approved_pending_mou')
    AND (
      (
        p.slug IS DISTINCT FROM 'hvac-technician'
        AND NOT EXISTS (
          SELECT 1 FROM public.courses c
          WHERE c.id = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201'::uuid
            AND (c.program_id = p_program OR EXISTS (
              SELECT 1 FROM public.program_courses pc
              WHERE pc.course_id = c.id AND pc.program_id = p_program
            ))
        )
      )
      OR rpc_private.holder_program_course_read('d48c61c4-8880-4d9d-9ab5-fab4dd51b201'::uuid)
    )
 )
$$;
REVOKE ALL ON FUNCTION rpc_private.holder_program_workbook_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION rpc_private.holder_program_workbook_read(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION rpc_private.workbook_program_access(p_program uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
 SELECT EXISTS(SELECT 1 FROM public.program_enrollments e
 WHERE coalesce(e.user_id,e.student_id)=(SELECT auth.uid()) AND e.program_id=p_program
 AND e.revoked_at IS NULL AND e.status IN ('active','enrolled','in_progress','confirmed','completed'))
 OR EXISTS(SELECT 1 FROM public.instructor_assignments a JOIN public.courses c ON c.id=a.course_id
 WHERE a.instructor_id=(SELECT auth.uid()) AND a.active AND c.program_id=p_program
 AND c.is_active AND c.status='published' AND rpc_private.assigned_educator_course_read(c.id))
 OR rpc_private.holder_program_workbook_read(p_program)
$$;
