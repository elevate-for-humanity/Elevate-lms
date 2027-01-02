-- 20260810062113_canonicalize_host_shop_subscription_identity: record of the migration applied to production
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

alter table public.host_shop_partnerships
  add column if not exists partner_id uuid references public.partners(id) on delete set null,
  add column if not exists shop_id uuid references public.shops(id) on delete set null,
  add column if not exists owner_id uuid references auth.users(id) on delete set null;

create unique index if not exists host_shop_partnerships_partner_uidx
  on public.host_shop_partnerships(partner_id)
  where partner_id is not null;

create unique index if not exists host_shop_partnerships_shop_uidx
  on public.host_shop_partnerships(shop_id)
  where shop_id is not null;

create unique index if not exists host_shop_partnerships_stripe_subscription_uidx
  on public.host_shop_partnerships(stripe_subscription_id)
  where stripe_subscription_id is not null;

create index if not exists host_shop_partnerships_owner_idx
  on public.host_shop_partnerships(owner_id)
  where owner_id is not null;
