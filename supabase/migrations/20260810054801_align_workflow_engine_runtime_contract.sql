-- 20260810054801_align_workflow_engine_runtime_contract: record of the migration applied to production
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

alter table public.workflow_runs
  add column if not exists duration_ms integer,
  add column if not exists retry_count integer not null default 0,
  add column if not exists platform_event_id uuid references public.platform_events(id) on delete set null;

alter table public.workflow_step_logs
  add column if not exists attempts integer not null default 1;

create index if not exists workflow_runs_platform_event_id_idx
  on public.workflow_runs(platform_event_id)
  where platform_event_id is not null;

create unique index if not exists workflow_runs_event_workflow_uidx
  on public.workflow_runs(platform_event_id, workflow_id)
  where platform_event_id is not null;
