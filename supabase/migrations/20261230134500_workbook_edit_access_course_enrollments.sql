-- Workbook edit access: recognize course_enrollments as enrollment proof for
-- every program, not only the two HVAC workbooks.
--
-- Root cause (Dec 30, 2026 line-by-line fix program, item J-01):
-- can_edit_digital_workbook proved enrollment from public.program_enrollments
-- alone for every workbook except the two HVAC slugs, where a
-- course_enrollments branch existed. When the Dec 24-27 course migrations
-- moved students into replacement courses, their program_enrollments rows were
-- revoked and their live enrollment became a course_enrollments row (e.g.
-- bookkeeping-v2-20261224). Those students' workbooks silently opened
-- read-only: the editor never issued a save request, and
-- digital_workbook_responses has had zero saves since Dec 22, 2026.
-- 12 of the 14 bookkeeping workbook responders were in exactly this state.
--
-- This change preserves every existing grant bit-for-bit (including the
-- HVAC-specific course mapping and the purchase-access path) and adds one
-- proof: an active/completed, unrevoked course_enrollments row in a
-- published, active course of the workbook's own program. Enrollment is
-- still required; no access is widened beyond enrolled students and
-- workbook purchasers.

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
