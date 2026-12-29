-- 20260807000423_sync_active_program_enrollments_to_course_access: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

create unique index if not exists course_enrollments_student_course_uidx
  on public.course_enrollments(student_id, course_id)
  where student_id is not null and course_id is not null;

create or replace function public.sync_active_program_enrollment_courses()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.user_id is null or new.program_id is null then
    return new;
  end if;

  if coalesce(new.enrollment_state, new.status) <> 'active' then
    return new;
  end if;

  insert into public.course_enrollments (
    student_id,
    course_id,
    status,
    progress,
    created_at,
    updated_at
  )
  select
    new.user_id,
    lc.id,
    'active',
    '0',
    now(),
    now()
  from public.lms_courses lc
  where lc.program_id = new.program_id
    and lc.is_active = true
    and not exists (
      select 1
      from public.course_enrollments ce
      where ce.student_id = new.user_id
        and ce.course_id = lc.id
    );

  return new;
end;
$$;

drop trigger if exists trg_sync_active_program_enrollment_courses on public.program_enrollments;
create trigger trg_sync_active_program_enrollment_courses
after insert or update of program_id, user_id, status, enrollment_state
on public.program_enrollments
for each row
execute function public.sync_active_program_enrollment_courses();

insert into public.course_enrollments (
  student_id,
  course_id,
  status,
  progress,
  created_at,
  updated_at
)
select
  pe.user_id,
  lc.id,
  'active',
  '0',
  now(),
  now()
from public.program_enrollments pe
join public.lms_courses lc
  on lc.program_id = pe.program_id
 and lc.is_active = true
where pe.user_id is not null
  and coalesce(pe.enrollment_state, pe.status) = 'active'
  and not exists (
    select 1
    from public.course_enrollments ce
    where ce.student_id = pe.user_id
      and ce.course_id = lc.id
  );
