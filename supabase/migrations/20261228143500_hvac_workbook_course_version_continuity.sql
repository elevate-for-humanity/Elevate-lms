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
