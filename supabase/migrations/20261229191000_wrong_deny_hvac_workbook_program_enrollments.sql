-- Wrong-deny sweep, fix D2 (Dec 29, 2026): the HVAC workbook pair -
-- public.can_edit_digital_workbook and the workbook_assigned_read
-- policy on public.digital_workbooks - carries a partial wrong-deny
-- left by 20261228143500_hvac_workbook_course_version_continuity.
-- Both already gate on the canonical program_enrollments table at the
-- program level, but for the two HVAC workbook slugs
-- (hvac-epa608-guided-practice, hvac-technician-workbook-v2) they
-- ADDITIONALLY require a legacy course_enrollments row on the exact
-- published course version (epa608-replacement-20261019 /
-- hvac-v2-20261224). A canonical-only HVAC learner - enrolled through
-- program_enrollments, with no legacy row on that exact course - is
-- denied reading and editing a workbook her program enrollment covers.
--
-- This migration restates both definitions with the production text
-- of 20261228143500 carried over character-identical, except that the
-- legacy slug-course EXISTS gains a canonical OR-twin: a
-- program_enrollments row (user_id OR student_id, revoked_at IS NULL,
-- the accepted status set) resolving to the SAME exact published
-- course - directly by course_id, through the enrollment's program
-- (courses.program_id), or through a program_courses link - satisfies
-- the slug branch exactly as the legacy row does. The purchase path
-- (rpc_private.workbook_purchase_access), the workbook admin branch,
-- the holder branch, and the instructor-assignment branch are
-- untouched, as is every other slug's behavior.
--
-- Additive only: eligibility after this migration is exactly the old
-- eligibility OR the canonical twin, so no learner who could read or
-- edit before loses access (newly ineligible: zero by construction),
-- and learners with no enrollment anywhere, and revoked or
-- cancelled-status canonical enrollments, are still denied. The
-- reviewed-set readback pin for this function (hvacInstructorReadQuery
-- in scripts/supabase/reviewed-stabilization-migrations.mjs) is updated
-- to this successor body's md5 in the same change, following the
-- Dec-28 pin's own precedent.
--
-- The Dec-28 file's trailing workbook-reactivation UPDATE is NOT
-- restated: it was a one-time data repair, already applied.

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
      ) or rpc_private.workbook_purchase_access(w.id)
    )
  )
$$;
