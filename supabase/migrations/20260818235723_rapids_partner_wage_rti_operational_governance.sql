-- 20260818235723_rapids_partner_wage_rti_operational_governance: record of the migration applied to production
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

alter table public.partners
  add column if not exists rapids_employer_number text,
  add column if not exists rapids_registration_status text,
  add column if not exists rapids_registered_at timestamptz,
  add column if not exists rapids_sponsor_registration_number text;

create unique index if not exists partners_rapids_employer_number_uidx
  on public.partners (rapids_employer_number)
  where rapids_employer_number is not null;

create table if not exists public.rapids_employer_wage_schedules (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.partners(id) on delete cascade,
  sponsor_registration_number text not null,
  standard_key text not null,
  occupation_code text not null,
  schedule_name text not null,
  schedule_version text,
  journeyworker_hourly_rate numeric(10,2),
  starting_hourly_rate numeric(10,2) not null,
  ending_hourly_rate numeric(10,2) not null,
  effective_from date,
  effective_to date,
  is_active boolean not null default true,
  source_system text not null default 'RAPIDS 2.0',
  source_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (partner_id, occupation_code, schedule_name, schedule_version)
);

create index if not exists rapids_employer_wage_schedules_partner_idx
  on public.rapids_employer_wage_schedules(partner_id, is_active);

create table if not exists public.rapids_rti_providers (
  id uuid primary key default gen_random_uuid(),
  sponsor_registration_number text not null,
  standard_key text not null,
  occupation_code text,
  provider_name text not null,
  partner_id uuid references public.partners(id) on delete set null,
  provider_user_id uuid references public.profiles(id) on delete set null,
  status text not null default 'active',
  added_at timestamptz,
  disabled_at timestamptz,
  source_system text not null default 'RAPIDS 2.0',
  source_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists rapids_rti_providers_program_idx
  on public.rapids_rti_providers(sponsor_registration_number, occupation_code, status);

alter table public.rapids_employer_wage_schedules enable row level security;
alter table public.rapids_rti_providers enable row level security;

create policy rapids_employer_wage_schedules_staff_read on public.rapids_employer_wage_schedules
for select to authenticated using (
  exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','super_admin','staff','org_admin'))
);

create policy rapids_rti_providers_staff_read on public.rapids_rti_providers
for select to authenticated using (
  exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','super_admin','staff','org_admin'))
);
