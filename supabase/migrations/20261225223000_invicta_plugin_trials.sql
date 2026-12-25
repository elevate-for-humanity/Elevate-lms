-- Invicta plugin trials (Elizabeth Greene, Dec 25, 2026).
--
-- The plugin model she ruled for Invicta:
--   * the plugin catalog is visible to every Invicta customer, so the
--     list itself shows a basic-plan customer what upgrading gets;
--   * USE is gated per plugin by a minimum Invicta plan tier, assigned
--     by weight — the Website Builder sits on the top tier (Invicta
--     Business) because it carries heavier coding;
--   * on a qualifying plan, each plugin can be tried for free with a
--     defined, limited free-credit allowance for that plugin; trial
--     use draws from that allowance, never from the customer's paid
--     Invicta credit balance;
--   * when the allowance is used up, the ONLY continuation is the
--     plugin's own subscription on its own product site. There are no
--     ongoing in-app credit draws for plugins beyond the allowance.
--
-- This table is the trial record: one row per customer per plugin,
-- written only by the plugin service (lib/invicta/plugins.ts) through
-- the service role. The credits themselves live in the plugin app's
-- existing trial wallet (public.user_app_credit_wallets /
-- public.user_app_credit_ledger under the plugin's own app_slug): the
-- grant goes through ensure_app_trial_wallet with this row's
-- allowance, and every draw is a ledger row written by the plugin
-- app's own machinery (for the Website Builder, the atomic commit in
-- lib/apps/website-builder-draft-commit.ts). This table never moves a
-- balance itself; it records that a plugin trial was opened, under
-- which Invicta plan, and with what allowance, so the plugin gate can
-- meter trial use against the allowance from the app's ledger.

create table if not exists public.invicta_plugin_trials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plugin_slug text not null,
  app_slug text not null,
  allowance_credits integer not null check (allowance_credits >= 0),
  granted_credits integer not null default 0 check (granted_credits >= 0),
  invicta_plan_slug text,
  status text not null default 'active'
    check (status in ('active', 'exhausted', 'ended')),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, plugin_slug)
);

comment on table public.invicta_plugin_trials is
  'One Invicta plugin trial per customer per plugin (lib/invicta/plugins.ts): the free-credit allowance granted into the plugin app''s own trial wallet, and the Invicta plan that authorized it. Draws are metered from the app''s credit ledger; this table moves no balance.';
comment on column public.invicta_plugin_trials.allowance_credits is
  'The plugin trial allowance, in the plugin app''s own credit units. Trial draws (negative user_app_credit_ledger rows for app_slug since started_at) are metered against it.';
comment on column public.invicta_plugin_trials.granted_credits is
  'Credits this plugin trial actually granted into the app trial wallet (0 when the wallet already existed — the platform never grants twice).';

create index if not exists invicta_plugin_trials_user_idx
  on public.invicta_plugin_trials (user_id, started_at);

alter table public.invicta_plugin_trials enable row level security;

drop policy if exists invicta_plugin_trials_select_own on public.invicta_plugin_trials;
create policy invicta_plugin_trials_select_own
  on public.invicta_plugin_trials
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_plugin_trials_service_role on public.invicta_plugin_trials;
create policy invicta_plugin_trials_service_role
  on public.invicta_plugin_trials
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.invicta_plugin_trials from anon, authenticated;
grant select on public.invicta_plugin_trials to authenticated;
grant all on public.invicta_plugin_trials to service_role;
