-- 20260822174823_sync_canonical_program_course_authority: record of the migration applied to production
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

create or replace function public.sync_canonical_program_course_authority()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_program_slug text;
begin
  if new.program_id is null or nullif(trim(new.slug), '') is null then
    return new;
  end if;

  select slug into v_program_slug
  from public.programs
  where id = new.program_id;

  if v_program_slug is null or new.slug <> v_program_slug then
    return new;
  end if;

  insert into public.program_course_map (program_slug, course_id, updated_at)
  values (v_program_slug, new.id, now())
  on conflict (program_slug)
  do update set course_id = excluded.course_id, updated_at = now();

  update public.programs
  set has_lms_course = true,
      lms_model = 'internal',
      delivery_model = 'internal_lms',
      updated_at = now()
  where id = new.program_id
    and (
      has_lms_course is distinct from true
      or lms_model is distinct from 'internal'
      or delivery_model is distinct from 'internal_lms'
    );

  return new;
end;
$$;

revoke all on function public.sync_canonical_program_course_authority() from public;

drop trigger if exists trg_sync_canonical_program_course_authority on public.courses;
create trigger trg_sync_canonical_program_course_authority
after insert or update of program_id, slug on public.courses
for each row
execute function public.sync_canonical_program_course_authority();

insert into public.program_course_map (program_slug, course_id, updated_at)
select p.slug, c.id, now()
from public.programs p
join public.courses c on c.program_id = p.id and c.slug = p.slug
where nullif(trim(p.slug), '') is not null
on conflict (program_slug)
do update set course_id = excluded.course_id, updated_at = now();

update public.programs p
set has_lms_course = true,
    lms_model = 'internal',
    delivery_model = 'internal_lms',
    updated_at = now()
where exists (
  select 1 from public.courses c
  where c.program_id = p.id and c.slug = p.slug
)
and (
  p.has_lms_course is distinct from true
  or p.lms_model is distinct from 'internal'
  or p.delivery_model is distinct from 'internal_lms'
);
