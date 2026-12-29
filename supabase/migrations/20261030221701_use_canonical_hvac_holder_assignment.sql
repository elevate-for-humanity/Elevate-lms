-- 20261030221701_use_canonical_hvac_holder_assignment: record of the migration applied to production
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

-- Respect the canonical enrollment assignment instead of a fixed program/holder UUID.
-- Keep this legacy HVAC-only trigger scoped to the canonical program slug.
create or replace function public.auto_assign_hvac_to_program_holder()
returns trigger language plpgsql set search_path = '' as $$
begin
  if lower(coalesce(new.status,'')) not in ('active','enrolled','in_progress','confirmed')
     or new.program_holder_id is null
     or coalesce(new.user_id,new.student_id) is null then return new; end if;
  if not exists(select 1 from public.programs p where p.id=new.program_id and p.slug='hvac-technician')
     or not exists(select 1 from public.program_holders h where h.id=new.program_holder_id and lower(coalesce(h.status,'')) in ('active','approved')) then return new; end if;
  insert into public.program_holder_students
    (program_holder_id,student_id,program_id,user_id,enrollment_id,status,label,enrolled_at)
  values
    (new.program_holder_id,coalesce(new.user_id,new.student_id),new.program_id,coalesce(new.user_id,new.student_id),new.id,'active','enrolled',now())
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.auto_assign_hvac_to_program_holder() from public;
