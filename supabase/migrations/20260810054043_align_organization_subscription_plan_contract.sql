-- 20260810054043_align_organization_subscription_plan_contract: record of the migration applied to production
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

alter table public.organization_subscriptions
  add column if not exists plan_id uuid references public.subscription_plans(id),
  add column if not exists billing_interval text;

update public.organization_subscriptions os
set plan_id = sp.id
from public.subscription_plans sp
where os.plan_id is null and sp.slug = os.plan_type;

alter table public.organization_subscriptions drop constraint if exists valid_plan_type;
alter table public.organization_subscriptions
  add constraint valid_plan_type check (
    plan_type = any (array['free'::text,'starter'::text,'solo'::text,'business'::text,'professional'::text,'enterprise'::text,'custom'::text])
  );

alter table public.organization_subscriptions
  add constraint organization_subscriptions_billing_interval_check
  check (billing_interval is null or billing_interval = any (array['month'::text,'year'::text]));

create index if not exists organization_subscriptions_plan_id_idx
  on public.organization_subscriptions(plan_id);
