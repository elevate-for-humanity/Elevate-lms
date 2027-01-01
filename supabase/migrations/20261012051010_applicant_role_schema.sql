-- 20261012051010_applicant_role_schema: record of the migration applied to production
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

-- Reclassify only accounts verified to have neither an active apprenticeship
-- nor an active program enrollment. Enrolled and operational staff are excluded.
create table public.roster_reclassification_audit (
  user_id uuid primary key references public.profiles(id),
  previous_profile jsonb not null,
  previous_roles jsonb not null,
  reason text not null default 'Owner requested verified non-enrolled accounts return to applicants',
  created_at timestamptz not null default now()
);
alter table public.roster_reclassification_audit enable row level security;
revoke all on public.roster_reclassification_audit from anon,authenticated;
grant all on public.roster_reclassification_audit to service_role;
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in (
'super_admin','admin','org_admin','advisor','staff','instructor','test_admin','proctor','student','learner','user','delegate','grant_client','apprentice','barber_apprentice','cosmetology_apprentice','sponsor','employer','recruiter','partner','host_shop','host_shop_admin','workforce_partner','parent','creator','case_manager','workforce_board','workforce_board_admin','program_holder','site_coordinator','provider','provider_admin','mentor','guest','applicant'));
insert into public.roles(name,description,is_system)
select 'applicant','Applicant account without active training enrollment',true where not exists(select 1 from public.roles where name='applicant');
