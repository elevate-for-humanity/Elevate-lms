-- 20260922133020_add_website_store_order_shipping: record of the migration applied to production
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

alter table public.website_store_orders
  add column if not exists subtotal_cents bigint,
  add column if not exists shipping_cents bigint not null default 0
    check (shipping_cents >= 0);

update public.website_store_orders
set subtotal_cents = total_cents - shipping_cents
where subtotal_cents is null;

alter table public.website_store_orders
  alter column subtotal_cents set not null;

alter table public.website_store_orders
  drop constraint if exists website_store_orders_subtotal_cents_check;

alter table public.website_store_orders
  add constraint website_store_orders_subtotal_cents_check
  check (subtotal_cents > 0 and total_cents = subtotal_cents + shipping_cents);
