-- 20260928165738_sync_apprentice_identity_contract: record of the migration applied to production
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

-- Keep canonical apprentice identity fields aligned without changing partner/test identities.
insert into public.user_roles(user_id, role)
select p.id, 'apprentice'
from public.profiles p
where p.role = 'apprentice'
  and exists (
    select 1 from public.program_enrollments pe
    where pe.user_id = p.id
      and pe.enrollment_state in ('active','enrolled','onboarding','confirmed','orientation_complete','documents_complete')
      and pe.program_slug in ('barber-apprenticeship','cosmetology-apprenticeship','esthetician-apprenticeship','nail-technician-apprenticeship','culinary-apprenticeship','electrical','plumbing')
  )
on conflict do nothing;

update public.profiles p
set portal_type = 'apprentice'
where p.role = 'apprentice'
  and exists (
    select 1 from public.program_enrollments pe
    where pe.user_id = p.id
      and pe.enrollment_state in ('active','enrolled','onboarding','confirmed','orientation_complete','documents_complete')
      and pe.program_slug in ('barber-apprenticeship','cosmetology-apprenticeship','esthetician-apprenticeship','nail-technician-apprenticeship','culinary-apprenticeship','electrical','plumbing')
  );

create or replace function public.sync_apprentice_identity_contract()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.role = 'apprentice' then
    new.portal_type := 'apprentice';
    insert into public.user_roles(user_id, role)
    values(new.id, 'apprentice')
    on conflict do nothing;
  end if;
  return new;
end $$;

drop trigger if exists sync_apprentice_identity_contract_trigger on public.profiles;
create trigger sync_apprentice_identity_contract_trigger
before insert or update of role on public.profiles
for each row execute function public.sync_apprentice_identity_contract();
