-- 20260825055724_reconcile_learner_workspace_contract: record of the migration applied to production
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

-- Reconcile the replayable migration history with the canonical learner
-- workspace columns already present in production. Fresh environments must
-- expose the same contract used by lib/learner/workspace.ts.

alter table public.onboarding_progress
  add column if not exists is_complete boolean default false,
  add column if not exists current_step integer;

alter table public.enrollment_requirements
  add column if not exists completed_at timestamptz;

comment on column public.onboarding_progress.is_complete is
  'Canonical learner-orientation completion state used by the learner workspace.';
comment on column public.onboarding_progress.current_step is
  'Current numbered learner-orientation step when the workflow uses ordered steps.';
comment on column public.enrollment_requirements.completed_at is
  'Timestamp recorded when an enrollment requirement reaches completed status.';
