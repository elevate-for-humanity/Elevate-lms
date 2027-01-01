-- 20261208123841_autonomous_recovery: record of the migration applied to production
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

-- Autonomous recovery (PARIS unification, ledger line 11).
--
-- One event ledger for every disposition the recovery sweeper takes
-- across ai_tasks, ultimate_build_jobs, ultimate_course_builds,
-- agentic_build_tasks and paris_code_repairs. An escalation IS a row
-- here with action='escalate': it is the admin-visible record that a
-- strand was found and why — the sweeper never silently drops a row.
--
-- Idempotency: `signature` identifies one disposition of one row in
-- one stale episode (queue, record, observed status, observed
-- updated_at, attempts, action). Its unique constraint makes a repeat
-- sweep — or a second sweeper racing the first — a no-op at the
-- ledger, and the sweeper additionally claims each row with a
-- compare-and-swap / lease write before mutating it (see
-- lib/recovery/supabase-recovery-adapter.mjs).
--
-- ai_tasks is intentionally NOT altered here: it is defined twice,
-- incompatibly, in earlier migrations (20240615000003 vs
-- 20260817000001) and the live Dev Studio shape matches neither
-- exactly, so adding columns to it from a migration would be a guess.
-- The sweeper handles both shapes at runtime and enforces attempt
-- ceilings for shapeless rows by counting events in this ledger.
create table if not exists public.autonomous_recovery_events (
  id uuid primary key default gen_random_uuid(),
  queue_name text not null check (queue_name in (
    'ai_tasks', 'ultimate_build_jobs', 'ultimate_course_builds',
    'agentic_build_tasks', 'paris_code_repairs'
  )),
  record_id uuid not null,
  action text not null check (action in ('retry', 'reclaim', 'escalate')),
  reason text not null,
  attempts_before integer not null default 0,
  max_attempts integer not null,
  signature text not null unique,
  sweeper_id text not null,
  acknowledged_at timestamptz,
  acknowledged_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists autonomous_recovery_events_queue_created_idx
  on public.autonomous_recovery_events (queue_name, created_at desc);
create index if not exists autonomous_recovery_events_record_idx
  on public.autonomous_recovery_events (queue_name, record_id);
create index if not exists autonomous_recovery_events_open_escalations_idx
  on public.autonomous_recovery_events (created_at desc)
  where action = 'escalate' and acknowledged_at is null;

alter table public.autonomous_recovery_events enable row level security;
revoke all on public.autonomous_recovery_events from anon, authenticated;
grant all on public.autonomous_recovery_events to service_role;

comment on table public.autonomous_recovery_events is
  'Autonomous recovery sweeper ledger: every retry/reclaim/escalation across all task queues. Escalations stay here until an admin acknowledges them; nothing stranded is silently dropped.';

-- ultimate_course_builds has no attempt counter in its base migration;
-- add the recovery counter the sweeper increments on reclaim/escalate.
alter table public.ultimate_course_builds
  add column if not exists recovery_attempts integer not null default 0
    check (recovery_attempts >= 0);

create index if not exists ultimate_course_builds_recovery_scan_idx
  on public.ultimate_course_builds (status, updated_at)
  where status = 'running';
