-- Workbook edit access: restore the canonical reviewed body of
-- can_edit_digital_workbook (the 20261230134500 generation).
--
-- Root cause (Jan 2, 2027 schema-leg stall, REVIEWED_MIGRATION_HVAC_
-- INSTRUCTOR_READBACK_FAILED): production's live body of
-- public.can_edit_digital_workbook (md5 47807f6e...) matches none of the
-- three reviewed generations. It is a direct-apply artifact that delegates
-- to rpc_private.workbook_program_access and drops the course_enrollments
-- enrollment proof migration 20261230134500 deliberately added (the Dec 30,
-- 2026 J-01 repair: students whose program_enrollments rows were revoked
-- when courses were replaced, leaving course_enrollments as their only
-- enrollment proof, silently lost workbook edit access). No migration in
-- the repository defines the delegating body; the reviewed set's final
-- verification pins this function, so the schema leg could not complete.
--
-- This successor re-creates the function from the exact reviewed
-- 20261230134500 text (body md5 31d6bda7e3ab1617a971f9c18309fac9, the pin
-- parisWorkbookEditDigest selects for any history carrying 20261230134500).
-- Enrollment is still required exactly as the reviewed body defines it;
-- no access is widened or narrowed relative to the reviewed contract.

create or replace function public.can_edit_digital_workbook(p_workbook_id uuid)
 returns boolean
 language sql
 stable
 set search_path to ''
as $function$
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
          or exists (
            select 1 from public.program_enrollments pe
            join public.courses c on (
              pe.course_id = c.id
              or pe.program_id = c.program_id
              or exists (select 1 from public.program_courses pc
                         where pc.program_id = pe.program_id and pc.course_id = c.id)
            )
            where (pe.user_id=(select auth.uid()) or pe.student_id=(select auth.uid()))
              and pe.revoked_at is null
              and lower(coalesce(pe.status, 'active')) in ('active','enrolled','in_progress','completed','confirmed')
              and c.program_id=w.program_id and c.is_active and c.status='published'
              and c.slug=case w.slug
                when 'hvac-epa608-guided-practice' then 'epa608-replacement-20261019'
                when 'hvac-technician-workbook-v2' then 'hvac-v2-20261224' end
          )
        )
      )
      or (
        w.slug not in ('hvac-epa608-guided-practice','hvac-technician-workbook-v2')
        and exists (
          select 1 from public.course_enrollments ce
          join public.courses c on c.id=ce.course_id
          where ce.student_id=(select auth.uid()) and ce.revoked_at is null
            and ce.status in ('active','completed')
            and c.program_id=w.program_id and c.is_active and c.status='published'
        )
      )
      or rpc_private.workbook_purchase_access(w.id)
    )
  )
$function$;
