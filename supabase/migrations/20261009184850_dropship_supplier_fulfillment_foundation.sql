-- 20261009184850_dropship_supplier_fulfillment_foundation: record of the migration applied to production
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

create table if not exists public.dropship_suppliers (
 id uuid primary key default gen_random_uuid(),
 code text not null unique,
 name text not null,
 integration_type text not null check (integration_type in ('api','affiliate')),
 enabled boolean not null default false,
 free_account_verified boolean not null default false,
 created_at timestamptz not null default now()
);
create table if not exists public.dropship_skus (
 id uuid primary key default gen_random_uuid(),
 supplier_id uuid not null references public.dropship_suppliers(id),
 product_id uuid not null references public.products(id),
 supplier_sku text not null,
 supplier_cost_cents integer not null check(supplier_cost_cents >= 0),
 shipping_cost_cents integer check(shipping_cost_cents >= 0),
 currency text not null default 'USD',
 inventory_quantity integer check(inventory_quantity >= 0),
 last_synced_at timestamptz,
 verified_image_url text,
 enabled boolean not null default false,
 unique(supplier_id,supplier_sku),
 unique(product_id,supplier_id)
);
create table if not exists public.dropship_fulfillments (
 id uuid primary key default gen_random_uuid(),
 store_order_id uuid not null references public.store_orders(id),
 supplier_id uuid not null references public.dropship_suppliers(id),
 status text not null default 'pending' check(status in ('pending','processing','submitted','shipped','delivered','failed','cancelled')),
 supplier_order_id text,
 idempotency_key text not null unique,
 items jsonb not null default '[]'::jsonb,
 tracking jsonb not null default '[]'::jsonb,
 attempt_count integer not null default 0,
 last_error text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(store_order_id,supplier_id)
);
create index if not exists dropship_fulfillments_status_idx on public.dropship_fulfillments(status,created_at);
create index if not exists dropship_skus_product_idx on public.dropship_skus(product_id);
alter table public.dropship_suppliers enable row level security;
alter table public.dropship_skus enable row level security;
alter table public.dropship_fulfillments enable row level security;
revoke all on public.dropship_suppliers,public.dropship_skus,public.dropship_fulfillments from anon,authenticated;
