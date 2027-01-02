DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref='isdgjcdabhxxozarmxta') THEN RAISE EXCEPTION 'QA identity mismatch'; END IF; END $$;
CREATE OR REPLACE FUNCTION rpc_private.holder_program_course_read(p_course uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION rpc_private.assigned_educator_course_read(p_course uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION rpc_private.holder_program_workbook_read(p_program uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;
CREATE OR REPLACE FUNCTION rpc_private.workbook_purchase_access(p_workbook uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
  SELECT 1 FROM public.digital_workbooks w
  JOIN public.products p ON p.slug=w.slug||'-workbook'
  JOIN public.user_entitlements e ON e.product_id=p.id
  WHERE w.id=p_workbook AND w.is_active
   AND e.user_id=(SELECT auth.uid()) AND e.status='active' AND e.revoked_at IS NULL
   AND EXISTS(SELECT 1 FROM public.store_orders o WHERE o.user_id=e.user_id AND o.status='paid'
     AND o.items @> jsonb_build_array(jsonb_build_object('product_id',p.id::text)))
 )
$function$;
CREATE OR REPLACE FUNCTION rpc_private.workbook_lesson_published(p_lesson uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS (
  SELECT 1 FROM public.course_lessons l JOIN public.courses c ON c.id=l.course_id
  WHERE l.id=p_lesson AND l.is_published AND l.status='published' AND c.is_active
 );
$function$;
CREATE OR REPLACE FUNCTION rpc_private.workbook_program_access(p_program uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.program_enrollments e
 WHERE coalesce(e.user_id,e.student_id)=(SELECT auth.uid()) AND e.program_id=p_program
 AND e.revoked_at IS NULL AND e.status IN ('active','enrolled','in_progress','confirmed','completed'))
 OR EXISTS(SELECT 1 FROM public.instructor_assignments a JOIN public.courses c ON c.id=a.course_id
 WHERE a.instructor_id=(SELECT auth.uid()) AND a.active AND c.program_id=p_program
 AND c.is_active AND c.status='published' AND rpc_private.assigned_educator_course_read(c.id))
 OR rpc_private.holder_program_workbook_read(p_program)
$function$;
CREATE OR REPLACE FUNCTION rpc_private.workbook_admin_read()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT security_private.privileged_session_mfa_satisfied() AND EXISTS(
  SELECT 1 FROM public.profiles p WHERE p.id=(SELECT auth.uid()) AND p.role IN ('admin','super_admin'))
$function$;
REVOKE ALL ON FUNCTION rpc_private.holder_program_course_read(uuid),rpc_private.assigned_educator_course_read(uuid),rpc_private.holder_program_workbook_read(uuid),rpc_private.workbook_purchase_access(uuid),rpc_private.workbook_lesson_published(uuid),rpc_private.workbook_program_access(uuid),rpc_private.workbook_admin_read() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION rpc_private.holder_program_course_read(uuid),rpc_private.assigned_educator_course_read(uuid),rpc_private.holder_program_workbook_read(uuid),rpc_private.workbook_purchase_access(uuid),rpc_private.workbook_lesson_published(uuid),rpc_private.workbook_program_access(uuid),rpc_private.workbook_admin_read() TO authenticated,service_role;
-- Preserve workbook continuity by course assignment. Do not modify learner
-- assignments, content, response rows, or scores. The previous program-wide
-- policy is insufficient when two versions of a program coexist.
alter policy workbook_assigned_read on public.digital_workbooks using (
  is_active and (
    rpc_private.workbook_purchase_access(id)
    or (select rpc_private.workbook_admin_read())
    or (
      rpc_private.workbook_program_access(program_id)
      and (
        slug not in ('hvac-epa608-guided-practice','hvac-technician-workbook-v2')
        or exists (
          select 1 from public.course_enrollments ce
          join public.courses c on c.id=ce.course_id
          where ce.student_id=(select auth.uid()) and ce.revoked_at is null
            and ce.status in ('active','completed')
            and c.program_id=digital_workbooks.program_id
            and c.is_active and c.status='published'
            and c.slug=case digital_workbooks.slug
              when 'hvac-epa608-guided-practice' then 'epa608-replacement-20261019'
              when 'hvac-technician-workbook-v2' then 'hvac-v2-20261224' end
        )
        or rpc_private.holder_program_workbook_read(program_id)
        or exists (
          select 1 from public.instructor_assignments a
          join public.courses c on c.id=a.course_id
          where a.instructor_id=(select auth.uid()) and a.active
            and c.program_id=digital_workbooks.program_id and c.is_active
            and c.status='published' and rpc_private.assigned_educator_course_read(c.id)
            and c.slug=case digital_workbooks.slug
              when 'hvac-epa608-guided-practice' then 'epa608-replacement-20261019'
              when 'hvac-technician-workbook-v2' then 'hvac-v2-20261224' end
        )
      )
    )
  )
);

create or replace function public.can_edit_digital_workbook(p_workbook_id uuid)
returns boolean language sql stable set search_path='' as $$
  select auth.uid() is not null and exists (
    select 1 from public.digital_workbooks w
    where w.id=p_workbook_id and w.is_active and (
      (
        exists (
          select 1 from public.program_enrollments e
          where coalesce(e.user_id,e.student_id)=(select auth.uid())
            and e.program_id=w.program_id and e.revoked_at is null
            and e.status in ('active','enrolled','in_progress','confirmed','completed')
        )
        and (
          w.slug not in ('hvac-epa608-guided-practice','hvac-technician-workbook-v2')
          or exists (
            select 1 from public.course_enrollments ce
            join public.courses c on c.id=ce.course_id
            where ce.student_id=(select auth.uid()) and ce.revoked_at is null
              and ce.status in ('active','completed')
              and c.program_id=w.program_id and c.is_active and c.status='published'
              and c.slug=case w.slug
                when 'hvac-epa608-guided-practice' then 'epa608-replacement-20261019'
                when 'hvac-technician-workbook-v2' then 'hvac-v2-20261224' end
          )
        )
      ) or rpc_private.workbook_purchase_access(w.id)
    )
  )
$$;

-- Restore the existing workbook only while published course assignments exist.
-- Student-facing RLS above limits access to the exact course version.
update public.digital_workbooks w
set is_active=true
where w.slug='hvac-epa608-guided-practice' and not w.is_active
  and exists (
    select 1 from public.courses c
    join public.course_enrollments ce on ce.course_id=c.id
    where c.slug='epa608-replacement-20261019' and c.program_id=w.program_id
      and c.is_active and c.status='published' and ce.revoked_at is null
      and ce.status in ('active','completed')
  );

DROP POLICY IF EXISTS qa_workbooks_enrolled_read ON public.digital_workbooks;
DROP POLICY IF EXISTS qa_workbook_sections_enrolled_read ON public.digital_workbook_sections;
DROP POLICY IF EXISTS qa_workbook_responses_owner ON public.digital_workbook_responses;
REVOKE ALL ON public.digital_workbooks,public.digital_workbook_sections,public.digital_workbook_responses FROM anon,authenticated;
GRANT SELECT ON public.digital_workbooks,public.digital_workbook_sections TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.digital_workbook_responses TO authenticated;
REVOKE ALL ON FUNCTION public.can_edit_digital_workbook(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_edit_digital_workbook(uuid) TO authenticated;
