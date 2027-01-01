-- 20260728230941_unified_studio_cfd_evaluation: record of the migration applied to production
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

begin;


-- ============================================================
-- CFD PROJECTS
-- ============================================================


create table if not exists public.cfd_projects (
  id uuid primary key default gen_random_uuid(),


  organization_id uuid not null,
  created_by uuid not null,


  name text not null,
  description text,


  solver text not null default 'openfoam'
    check (solver in ('openfoam')),


  status text not null default 'draft'
    check (
      status in (
        'draft',
        'validating',
        'ready',
        'queued',
        'running',
        'completed',
        'failed',
        'cancelled'
      )
    ),


  configuration jsonb not null default '{}'::jsonb,


  input_media_asset_ids uuid[] not null default '{}',
  output_media_asset_ids uuid[] not null default '{}',


  container_job_id text,
  failure_message text,


  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);


create index if not exists
  cfd_projects_org_created_idx
on public.cfd_projects (
  organization_id,
  created_at desc
);


create index if not exists
  cfd_projects_org_status_idx
on public.cfd_projects (
  organization_id,
  status
);


alter table public.cfd_projects enable row level security;


drop policy if exists
  "cfd service role full access"
on public.cfd_projects;


create policy
  "cfd service role full access"
on public.cfd_projects
for all
to service_role
using (true)
with check (true);


-- ============================================================
-- EVALUATION RUN AUDIT SUPPORT
-- ============================================================


create table if not exists public.platform_evaluation_runs (
  id uuid primary key default gen_random_uuid(),


  organization_id uuid not null,
  created_by uuid not null,


  evaluation_type text not null
    check (
      evaluation_type in (
        'ai-response',
        'course-quality',
        'content-quality',
        'accessibility',
        'route',
        'workflow',
        'security'
      )
    ),


  resource_type text not null,
  resource_id text not null,


  status text not null default 'queued'
    check (
      status in (
        'queued',
        'running',
        'passed',
        'failed',
        'error',
        'cancelled'
      )
    ),


  score numeric(5,2),
  findings jsonb not null default '[]'::jsonb,
  error_message text,


  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);


create index if not exists
  platform_evaluation_runs_org_created_idx
on public.platform_evaluation_runs (
  organization_id,
  created_at desc
);


alter table public.platform_evaluation_runs enable row level security;


drop policy if exists
  "evaluation service role full access"
on public.platform_evaluation_runs;


create policy
  "evaluation service role full access"
on public.platform_evaluation_runs
for all
to service_role
using (true)
with check (true);


commit;
