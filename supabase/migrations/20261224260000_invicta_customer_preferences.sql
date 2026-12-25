-- Invicta customer preferences — model / intensity / environment
-- personalization (Elizabeth Greene, Dec 24, 2026).
--
-- Customers personalize the studio: a default model, a default
-- intensity, favorite models, a default environment, and per-workspace
-- environment overrides. The preferences live with the CRM record
-- (this table) — the platform's side of the product, exactly like
-- invicta_customer_workspaces. They never touch the customer's repo or
-- Supabase project.
--
-- Values are validated in code against the catalogs
-- (lib/invicta/model-catalog.ts, lib/invicta/environments.ts) before
-- every write; the columns stay plain text/jsonb so a future catalog
-- entry needs no schema change. One row per customer (user_id is the
-- primary key), isolated by the same RLS pattern as
-- 20261224230000_invicta_customer_workspaces.sql: the owner can read
-- their own row, the service role (the customer API) manages it.

create table if not exists public.invicta_customer_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  default_model text not null default 'elevate',
  default_intensity text not null default 'standard',
  default_environment text not null default 'auto',
  favorite_models jsonb not null default '[]'::jsonb,
  workspace_environments jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.invicta_customer_preferences is
  'One Invicta personalization row per customer: default model / intensity / environment, favorite models, and per-workspace environment overrides (repo full name -> environment id). CRM data only; written and read by lib/invicta/preferences.ts.';
comment on column public.invicta_customer_preferences.default_model is
  'An InvictaModelId from lib/invicta/model-catalog.ts (validated in code).';
comment on column public.invicta_customer_preferences.default_intensity is
  'light | standard | deep (lib/invicta/model-catalog.ts).';
comment on column public.invicta_customer_preferences.default_environment is
  'An InvictaEnvironmentId from lib/invicta/environments.ts (validated in code).';
comment on column public.invicta_customer_preferences.workspace_environments is
  'JSON object mapping a workspace GitHub repo full name to an environment id override.';

alter table public.invicta_customer_preferences enable row level security;

drop policy if exists invicta_customer_preferences_select_own on public.invicta_customer_preferences;
create policy invicta_customer_preferences_select_own
  on public.invicta_customer_preferences
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_customer_preferences_service_role on public.invicta_customer_preferences;
create policy invicta_customer_preferences_service_role
  on public.invicta_customer_preferences
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.invicta_customer_preferences from anon, authenticated;
grant select on public.invicta_customer_preferences to authenticated;
grant all on public.invicta_customer_preferences to service_role;
