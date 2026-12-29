-- 20261014201713_paris_combined_runtime: record of the migration applied to production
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

-- Combined AI observation stream; existing work queues remain authoritative.
create table if not exists public.paris_runtime_events (
  id uuid primary key default gen_random_uuid(),
  identity text not null default 'PARIS' check (identity = 'PARIS'),
  kind text not null check (kind in ('inference','command','workflow')),
  operation text not null,
  status text not null check (status in ('completed','failed','blocked','approval_required','running','advisory')),
  actor_id uuid,
  correlation_id text,
  provider text,
  duration_ms integer not null check (duration_ms >= 0),
  failure_category text,
  recovery text,
  next_action text,
  created_at timestamptz not null default now()
);
create index if not exists paris_runtime_events_recent on public.paris_runtime_events(created_at desc);
create index if not exists paris_runtime_events_actor on public.paris_runtime_events(actor_id, created_at desc);
alter table public.paris_runtime_events enable row level security;
revoke all on public.paris_runtime_events from public, anon, authenticated;
grant select, insert, delete on public.paris_runtime_events to service_role;
create policy paris_runtime_events_service on public.paris_runtime_events for all to service_role using (true) with check (true);
comment on table public.paris_runtime_events is 'PARIS combined runtime observations; no prompt, response, secret, or autonomous replay payload.';
-- Bound telemetry storage without consuming inference or introducing another queue.
select cron.schedule('paris-runtime-observation-retention', '17 3 * * *',
  $$delete from public.paris_runtime_events where created_at < now() - interval '30 days'$$);
