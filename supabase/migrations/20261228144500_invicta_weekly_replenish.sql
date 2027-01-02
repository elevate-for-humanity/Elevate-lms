-- Invicta weekly replenish + credit alerts (owner rulings, Dec 28, 2026).
--
-- THE MODEL. Pro and Business subscriptions run on two rhythms:
--   * MONTHLY ANNIVERSARY (unchanged by this migration): each paid
--     monthly invoice grants the plan's full allotment (Pro 250 /
--     Business 700 regular credits) through grantInvictaMonthlyCredits
--     — the full figure ADDED on top of the existing balance, once per
--     paid invoice, keyed by the invoice id.
--   * WEEKLY REPLENISH (new here): once a week, each purse is refilled
--     UP TO 25 credits — difference only. A balance of 5 receives 20;
--     a balance at or above 25 receives nothing; a replenish never
--     cuts a balance down, so anniversary and purchased credits are
--     never taken away by it. Pro and Business ONLY ("only for Pro
--     users — and anything above Pro"): Personal carries no weekly
--     replenish, and trial accounts never replenish — the trial grant
--     (20 regular + 5 work) is one-time.
--
-- THE FIGURES ARE CATALOG SETTINGS, not code: weekly_refill_to
-- (regular purse) and work_weekly_refill_to (work purse) land on the
-- two plan records below, read through lib/invicta/plans.ts like
-- credits_monthly already is. Changing the figure is a catalog
-- update. The 250 / 700 credits_monthly figures are NOT touched —
-- they remain the plans' monthly anniversary allotments; the weekly
-- figure is a separate number and a separate setting so the two can
-- never be confused for each other.
--
-- THE PROCESSOR (lib/invicta/replenish.ts, run by the
-- invicta-weekly-replenish cron route) anchors each account's week on
-- its own subscription period start, checks the credit ledger for
-- the week's idempotency key before granting, and grants through
-- grant_app_credits with operation 'weekly_credit_replenish' — so a
-- week pays exactly once even if the processor runs daily, and every
-- replenish is a ledger row like every other credit movement.
--
-- THE ALERT: when a replenish adds credits, one row lands in
-- public.invicta_credit_alerts — the in-product alert the customer
-- sees, stating what was added to each purse and when the next
-- weekly replenish comes. The (user_id, kind, week_key) uniqueness is
-- the alert-side backstop for the same one-payment-per-week rule.

-- ─── Weekly replenish figures on the Pro / Business plan records ───────────

update public.subscription_plans
set limits = limits || '{"weekly_refill_to": 25, "work_weekly_refill_to": 25}'::jsonb
where slug in ('invicta-pro', 'invicta-business');

-- ─── Customer credit alerts ────────────────────────────────────────────────

create table if not exists public.invicta_credit_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  message text not null,
  regular_added integer not null default 0,
  work_added integer not null default 0,
  regular_balance_after integer,
  work_balance_after integer,
  next_replenish_at timestamptz not null,
  week_key text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists invicta_credit_alerts_one_per_week
  on public.invicta_credit_alerts (user_id, kind, week_key);

create index if not exists invicta_credit_alerts_user_created
  on public.invicta_credit_alerts (user_id, created_at desc);

comment on table public.invicta_credit_alerts is
  'In-product Invicta credit alerts for the customer: one row per weekly replenish that added credits (kind weekly_replenish), stating what was added to each purse and when the next replenish comes. Written by lib/invicta/replenish.ts; read by the customer account surface.';
comment on column public.invicta_credit_alerts.week_key is
  'The replenish cycle the alert belongs to (e.g. w3 — the third week after the subscription period start). Unique per (user_id, kind): a week alerts once, like it pays once.';
comment on column public.invicta_credit_alerts.next_replenish_at is
  'When the customer''s next weekly replenish falls — the date the alert promises, computed from the same anchor the processor uses.';

alter table public.invicta_credit_alerts enable row level security;

drop policy if exists invicta_credit_alerts_select_own on public.invicta_credit_alerts;
create policy invicta_credit_alerts_select_own
  on public.invicta_credit_alerts
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists invicta_credit_alerts_service_role on public.invicta_credit_alerts;
create policy invicta_credit_alerts_service_role
  on public.invicta_credit_alerts
  for all
  to service_role
  using (true)
  with check (true);

revoke all on public.invicta_credit_alerts from anon, authenticated;
grant select on public.invicta_credit_alerts to authenticated;
grant all on public.invicta_credit_alerts to service_role;
