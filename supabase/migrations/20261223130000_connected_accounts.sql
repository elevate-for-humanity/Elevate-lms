-- Connected accounts ("plugins" in the owner's words, Dec 23, 2026):
-- a Dev Studio user connects their OWN GitHub / Supabase account and the
-- agents work through that connection on that user's behalf. This is the
-- registry half of that feature. The OAuth flows, API routes and the agent
-- credential helper live in lib/connections/.
--
-- Token material NEVER lands in this table. A row stores only the NAME of
-- the platform_secrets entry (secret_key / refresh_secret_key) that holds
-- the token in the vault, written through set_platform_secret and read
-- through get_platform_secret — the same indirection the platform's own
-- credentials use (lib/secrets.ts). Disconnect deletes the vault entries
-- through delete_platform_secret (added below) so a revoked connection
-- leaves no reachable credential behind.
--
-- Tenancy follows the platform pattern: user_id is the person who granted
-- the connection; tenant_id is the optional organization scope (nullable,
-- like platform_integrations.tenant_id). RLS is enabled; the only
-- authenticated policy is "read your own rows" — every write goes through
-- the service role from the connection routes, which bind rows to the
-- session user server-side.

create table if not exists public.user_external_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tenant_id uuid references public.tenants(id) on delete cascade,
  provider text not null check (provider in ('github', 'supabase')),
  external_account_id text not null,
  external_account_login text,
  external_account_name text,
  scopes text[] not null default '{}'::text[],
  status text not null default 'connected'
    check (status in ('connected', 'revoked', 'error')),
  secret_key text not null,
  refresh_secret_key text,
  token_expires_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  connected_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.user_external_connections is
  'Per-user external account connections (GitHub, Supabase) for Dev Studio. Token material lives only in the vault via platform_secrets; rows hold secret key NAMES, never values.';
comment on column public.user_external_connections.secret_key is
  'Name of the platform_secrets entry holding the access token (vault). Never a token value.';
comment on column public.user_external_connections.refresh_secret_key is
  'Name of the platform_secrets entry holding the refresh token, when the provider issued one. Never a token value.';

-- One live connection per (user, provider, external account). A revoked
-- row is history and does not block reconnecting the same account.
create unique index if not exists user_external_connections_active_unique
  on public.user_external_connections (user_id, provider, external_account_id)
  where status <> 'revoked';

create index if not exists user_external_connections_user_provider_idx
  on public.user_external_connections (user_id, provider, status);

alter table public.user_external_connections enable row level security;

drop policy if exists user_external_connections_select_own on public.user_external_connections;
create policy user_external_connections_select_own
  on public.user_external_connections
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists user_external_connections_service_role on public.user_external_connections;
create policy user_external_connections_service_role
  on public.user_external_connections
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.user_external_connections from anon, authenticated;
grant select on public.user_external_connections to authenticated;
grant all on public.user_external_connections to service_role;

-- Companion to set_platform_secret: remove a vault-backed platform secret
-- completely (row + vault entry) so disconnecting an account destroys the
-- stored credential instead of orphaning it. Service role only, matching
-- the grants on set_platform_secret / get_platform_secret.
create or replace function public.delete_platform_secret(p_key text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  v_id uuid;
begin
  if p_key is null or p_key !~ '^[A-Z][A-Z0-9_]{1,127}$' then
    raise exception 'Invalid platform secret key';
  end if;

  select vault_secret_id into v_id
  from public.platform_secrets
  where key = p_key
  for update;

  delete from public.platform_secrets where key = p_key;

  if v_id is not null then
    delete from vault.secrets where id = v_id;
  end if;
end;
$$;

revoke all on function public.delete_platform_secret(text) from public, anon, authenticated;
grant execute on function public.delete_platform_secret(text) to service_role;
