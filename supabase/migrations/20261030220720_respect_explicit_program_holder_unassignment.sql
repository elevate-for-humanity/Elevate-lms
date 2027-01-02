-- 20261030220720_respect_explicit_program_holder_unassignment: record of the migration applied to production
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
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.program_id is null then new.program_holder_id := null; return new; end if;
  if lower(coalesce(new.status,'')) in ('cancelled','canceled','rejected','withdrawn') then
    new.program_holder_id := null; return new;
  end if;
  -- Preserve explicit assignments AND deliberate unassignment on the same program.
  -- Defaults apply when first enrolling or changing programs, never on unrelated edits.
  if tg_op = 'UPDATE' then
    if new.program_id is not distinct from old.program_id then return new; end if;
  elsif new.program_holder_id is not null then return new;
  end if;
  if lower(coalesce(new.status,'')) not in ('active','enrolled','completed','graduated') then
    new.program_holder_id := null; return new;
  end if;
  select php.program_holder_id into new.program_holder_id
  from public.program_holder_programs php
  join public.program_holders ph on ph.id=php.program_holder_id
  where php.program_id=new.program_id
    and coalesce(php.status,'active')='active'
    and coalesce(ph.status,'active')='active'
  order by coalesce(php.is_primary,false) desc,php.created_at asc,php.id asc limit 1;
  return new;
end;
$$;
revoke all on function public.assign_program_holder_to_enrollment() from public;
