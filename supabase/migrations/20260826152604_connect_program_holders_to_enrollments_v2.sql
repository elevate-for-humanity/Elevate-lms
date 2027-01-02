-- 20260826152604_connect_program_holders_to_enrollments_v2: record of the migration applied to production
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

create or replace function public.assign_program_holder_to_enrollment()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.program_id is null then
    return new;
  end if;

  if new.program_holder_id is null
     or (tg_op = 'UPDATE' and new.program_id is distinct from old.program_id) then
    select php.program_holder_id
      into new.program_holder_id
    from public.program_holder_programs php
    join public.program_holders ph on ph.id = php.program_holder_id
    where php.program_id = new.program_id
      and coalesce(php.status, 'active') = 'active'
      and coalesce(ph.status, 'active') = 'active'
    order by coalesce(php.is_primary, false) desc, php.created_at asc, php.id asc
    limit 1;
  end if;

  return new;
end;
$$;

drop trigger if exists program_enrollments_assign_program_holder on public.program_enrollments;
create trigger program_enrollments_assign_program_holder
before insert or update of program_id, program_holder_id
on public.program_enrollments
for each row
execute function public.assign_program_holder_to_enrollment();

update public.program_enrollments pe
set program_holder_id = (
      select php.program_holder_id
      from public.program_holder_programs php
      join public.program_holders ph on ph.id = php.program_holder_id
      where php.program_id = pe.program_id
        and coalesce(php.status, 'active') = 'active'
        and coalesce(ph.status, 'active') = 'active'
      order by coalesce(php.is_primary, false) desc, php.created_at asc, php.id asc
      limit 1
    ),
    updated_at = now()
where pe.program_holder_id is null
  and exists (
    select 1
    from public.program_holder_programs php
    join public.program_holders ph on ph.id = php.program_holder_id
    where php.program_id = pe.program_id
      and coalesce(php.status, 'active') = 'active'
      and coalesce(ph.status, 'active') = 'active'
  );

create or replace function public.sync_program_holder_assignment_enrollments()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(new.status, 'active') = 'active' then
    update public.program_enrollments
    set program_holder_id = new.program_holder_id,
        updated_at = now()
    where program_id = new.program_id
      and (program_holder_id is null or coalesce(new.is_primary, false));
  end if;
  return new;
end;
$$;

drop trigger if exists program_holder_programs_sync_enrollments on public.program_holder_programs;
create trigger program_holder_programs_sync_enrollments
after insert or update of program_holder_id, program_id, status, is_primary
on public.program_holder_programs
for each row
execute function public.sync_program_holder_assignment_enrollments();

revoke all on function public.assign_program_holder_to_enrollment() from public;
revoke all on function public.sync_program_holder_assignment_enrollments() from public;
