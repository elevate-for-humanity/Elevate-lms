-- 20260728224831_create_platform_audit_events: record of the migration applied to production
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

-- Platform Audit Events table for centralized audit logging

create table if not exists public.platform_audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid,
  actor_user_id uuid,
  actor_type text not null check (actor_type in ('user', 'agent', 'system')),
  actor_name text,
  action text not null,
  resource_type text not null,
  resource_id text,
  status text not null check (status in ('started', 'succeeded', 'failed', 'denied')),
  metadata jsonb not null default '{}'::jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz not null default now()
);

-- Indexes for common queries
create index if not exists idx_audit_events_org_created on public.platform_audit_events (organization_id, created_at desc);
create index if not exists idx_audit_events_actor_created on public.platform_audit_events (actor_user_id, created_at desc);
create index if not exists idx_audit_events_action on public.platform_audit_events (action, created_at desc);
create index if not exists idx_audit_events_resource on public.platform_audit_events (resource_type, resource_id);
create index if not exists idx_audit_events_status on public.platform_audit_events (status, created_at desc);

-- Row Level Security
alter table public.platform_audit_events enable row level security;

-- Policy: Users can view their own audit events
create policy "Users can view own audit events"
  on public.platform_audit_events
  for select
  using (actor_user_id = auth.uid());

-- Policy: Service role can do everything
create policy "Service role full access"
  on public.platform_audit_events
  for all
  using (auth.jwt()->>'role' = 'service_role');
