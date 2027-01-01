-- 20260916101513_link_ai_tasks_to_studio_runs: record of the migration applied to production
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

alter table public.ai_tasks
  add column if not exists studio_run_id uuid references public.studio_runs(id) on delete set null,
  add column if not exists studio_run_step_id uuid references public.studio_run_steps(id) on delete set null;

create index if not exists ai_tasks_studio_run_id_idx
  on public.ai_tasks(studio_run_id, created_at);
create index if not exists ai_tasks_studio_run_step_id_idx
  on public.ai_tasks(studio_run_step_id, created_at)
  where studio_run_step_id is not null;

comment on column public.ai_tasks.studio_run_id is
  'Canonical Studio run that owns this task.';
comment on column public.ai_tasks.studio_run_step_id is
  'Canonical Studio run step that dispatched this task.';
