-- Owner-granted app access (Dec 27, 2026).
--
-- Root need: Elizabeth granted Icy Williams (Legacy 83 Business) the full
-- Website Builder editor as part of her package. App access on the
-- platform is per-user (user_app_subscriptions), and Icy has no platform
-- account yet, so there was nothing to attach the grant to — the same
-- shape of gap website_collaborators solved for site ownership.
--
-- This table records a standing grant of an app to a person, keyed by
-- email: app slug, plan, access period, and the source of the grant.
-- getWebsiteBuilderAccess materializes a matching grant into the normal
-- user_app_subscriptions row the first time the person passes the gate
-- signed in (lib/apps/app-access-grants.ts). The row it writes is an
-- access record in the platform's own shape (status 'active', no
-- payment-provider id) — no billing row, price, or charge is created or
-- implied by a grant. Revoking access = set the grant status to
-- 'revoked' (stops future materialization) and delete the materialized
-- subscription row.
--
-- RLS is enabled with no public policies: grants are read and written
-- only through the service-role admin client inside the access gate.

create table if not exists public.app_access_grants (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  app_slug text not null,
  plan text not null default 'starter',
  status text not null default 'active',
  current_period_end timestamptz,
  source text not null,
  note text,
  created_at timestamptz not null default now(),
  constraint app_access_grants_status_check check (status in ('active', 'revoked')),
  constraint app_access_grants_email_lowercase check (email = lower(email))
);

create unique index if not exists app_access_grants_email_app_key
  on public.app_access_grants (email, app_slug);

alter table public.app_access_grants enable row level security;

comment on table public.app_access_grants is
  'Standing owner grants of an app to a person, keyed by email. Materialized into user_app_subscriptions by the app access gate at first signed-in pass; RLS closed to anon/authenticated roles.';
