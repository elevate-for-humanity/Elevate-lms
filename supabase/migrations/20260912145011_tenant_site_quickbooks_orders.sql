-- 20260912145011_tenant_site_quickbooks_orders: record of the migration applied to production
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

create table if not exists public.tenant_site_orders (
  id uuid primary key default gen_random_uuid(),
  website_id uuid not null references public.user_websites(id) on delete restrict,
  owner_user_id uuid references auth.users(id) on delete set null,
  checkout_attempt_id uuid not null unique,
  billing_invoice_id uuid references public.billing_invoices(id) on delete set null,
  billing_provider text not null default 'quickbooks' check (billing_provider in ('quickbooks')),
  provider_invoice_id text,
  invoice_number text,
  customer_name text not null,
  customer_email text not null,
  customer_phone text,
  shipping_address jsonb not null default '{}'::jsonb,
  items jsonb not null default '[]'::jsonb,
  subtotal_cents bigint not null check (subtotal_cents >= 0),
  shipping_cents bigint not null default 0 check (shipping_cents >= 0),
  tax_cents bigint not null default 0 check (tax_cents >= 0),
  total_cents bigint not null check (total_cents >= 0),
  currency text not null default 'USD',
  status text not null default 'pending' check (status in ('pending','invoice_creating','payment_due','paid','fulfillment_pending','fulfilled','canceled','failed')),
  payment_url text,
  source_host text,
  source_path text,
  notes text,
  paid_at timestamptz,
  fulfilled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tenant_site_orders_website_idx on public.tenant_site_orders (website_id, created_at desc);
create index if not exists tenant_site_orders_status_idx on public.tenant_site_orders (status, created_at desc);
create unique index if not exists tenant_site_orders_billing_invoice_uidx on public.tenant_site_orders (billing_invoice_id) where billing_invoice_id is not null;
alter table public.tenant_site_orders enable row level security;
revoke all on public.tenant_site_orders from anon, authenticated;
comment on table public.tenant_site_orders is 'Server-priced Website Builder orders synchronized to the provider-neutral billing ledger and QuickBooks.';
