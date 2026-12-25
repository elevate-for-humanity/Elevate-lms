-- Invicta customer workspaces — strict isolation + auto-provisioning
-- (Elizabeth Greene, Dec 24, 2026).
--
-- Every Invicta customer gets THEIR OWN GitHub repository and THEIR OWN
-- Supabase project, created inside the customer's own connected accounts
-- (public.user_external_connections, migration 20261223130000 — the OAuth
-- grant and the vault-backed credential are the customer's). Elevate's
-- platform stores ONLY the CRM record below: which repo / project were
-- provisioned for the customer, the provisioning status, and the ledger
-- of provisioning steps. No customer code, no customer artifacts, and no
-- credential material ever land in these tables — tokens stay in the
-- platform_secrets vault behind lib/connections/.
--
-- The orchestrator is lib/invicta/provisioning.ts (ensureInvictaWorkspace).
-- It is idempotent: user_id is unique on the workspace, and every
-- provisioning event carries a unique idempotency_key, so fulfillment /
-- trial replays advance nothing twice.
--
-- NOTE on the timestamp: 20261224220000 was already taken by
-- 20261224220000_drug_test_collection_program.sql, so this migration
-- uses 20261224230000 (still after 20261223210000_invicta_commerce.sql).

create table if not exists public.invicta_customer_workspaces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  status text not null default 'pending_connection'
    check (status in ('pending_connection', 'provisioning', 'ready', 'error')),
  github_connected boolean not null default false,
  github_repo_full_name text,
  github_repo_url text,
  supabase_connected boolean not null default false,
  supabase_project_ref text,
  supabase_project_name text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.invicta_customer_workspaces is
  'One isolated Invicta workspace per customer: pointers to the customer''s OWN GitHub repo and Supabase project, provisioned by lib/invicta/provisioning.ts through their connected accounts. CRM data only — never customer code or credentials.';
comment on column public.invicta_customer_workspaces.status is
  'pending_connection | provisioning | ready | error. ready only when both the GitHub repo and the Supabase project exist.';

create table if not exists public.invicta_provisioning_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid references public.invicta_customer_workspaces(id) on delete cascade,
  step text not null,
  status text not null check (status in ('started', 'succeeded', 'failed', 'skipped')),
  detail jsonb not null default '{}'::jsonb,
  idempotency_key text unique,
  created_at timestamptz not null default now()
);

comment on table public.invicta_provisioning_events is
  'The Invicta provisioning ledger: one row per step attempt (workspace, github_repository, supabase_project). idempotency_key makes fulfillment/trial replays safe.';

create index if not exists invicta_provisioning_events_user_idx
  on public.invicta_provisioning_events (user_id, created_at);
create index if not exists invicta_provisioning_events_workspace_idx
  on public.invicta_provisioning_events (workspace_id, created_at);

alter table public.invicta_customer_workspaces enable row level security;
alter table public.invicta_provisioning_events enable row level security;

drop policy if exists invicta_customer_workspaces_select_own on public.invicta_customer_workspaces;
create policy invicta_customer_workspaces_select_own
  on public.invicta_customer_workspaces
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_customer_workspaces_service_role on public.invicta_customer_workspaces;
create policy invicta_customer_workspaces_service_role
  on public.invicta_customer_workspaces
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists invicta_provisioning_events_select_own on public.invicta_provisioning_events;
create policy invicta_provisioning_events_select_own
  on public.invicta_provisioning_events
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_provisioning_events_service_role on public.invicta_provisioning_events;
create policy invicta_provisioning_events_service_role
  on public.invicta_provisioning_events
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.invicta_customer_workspaces from anon, authenticated;
grant select on public.invicta_customer_workspaces to authenticated;
grant all on public.invicta_customer_workspaces to service_role;

revoke all on public.invicta_provisioning_events from anon, authenticated;
grant select on public.invicta_provisioning_events to authenticated;
grant all on public.invicta_provisioning_events to service_role;
