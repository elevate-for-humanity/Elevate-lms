-- 20260810053540_upgrade_platform_events_for_orchestration: record of the migration applied to production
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

alter table public.platform_events
  add column if not exists source text,
  add column if not exists correlation_id text,
  add column if not exists idempotency_key text,
  add column if not exists tenant_id uuid,
  add column if not exists processing_status text not null default 'observed',
  add column if not exists attempts integer not null default 0,
  add column if not exists available_at timestamptz not null default now(),
  add column if not exists last_error text;

create unique index if not exists platform_events_idempotency_key_uidx
  on public.platform_events (idempotency_key)
  where idempotency_key is not null;

create index if not exists platform_events_pending_idx
  on public.platform_events (processing_status, available_at, created_at)
  where processing_status in ('pending','processing','failed');

create index if not exists platform_events_correlation_idx
  on public.platform_events (correlation_id, created_at desc)
  where correlation_id is not null;

create index if not exists platform_events_tenant_idx
  on public.platform_events (tenant_id, created_at desc)
  where tenant_id is not null;

comment on table public.platform_events is 'Canonical cross-platform event ledger for identity, commerce, billing, entitlement, provisioning, workflow, LMS, workforce, and AI orchestration.';
