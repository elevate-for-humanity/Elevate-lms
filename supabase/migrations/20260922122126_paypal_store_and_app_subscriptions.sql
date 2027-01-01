-- 20260922122126_paypal_store_and_app_subscriptions: record of the migration applied to production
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

-- Elevate billing authority: PayPal collects approved online payments and
-- subscriptions; QuickBooks is the invoice/accounting ledger. No new runtime
-- checkout may create charges through a retired provider.

alter table public.billing_invoices drop constraint if exists billing_invoices_provider_check;
alter table public.billing_invoices add constraint billing_invoices_provider_check check (provider = 'quickbooks');

alter table public.billing_schedules drop constraint if exists billing_schedules_provider_check;
alter table public.billing_schedules add constraint billing_schedules_provider_check check (provider = 'quickbooks');

alter table public.billing_schedules
  add column if not exists collection_mode text not null default 'automatic'
    check (collection_mode in ('automatic', 'manual_invoice')),
  add column if not exists collection_provider text not null default 'paypal'
    check (collection_provider in ('paypal', 'none')),
  add column if not exists provider_product_id text,
  add column if not exists provider_plan_id text,
  add column if not exists provider_subscription_id text,
  add column if not exists provider_status text not null default 'not_configured'
    check (provider_status in ('not_configured','approval_pending','active','suspended','canceled','expired','failed')),
  add column if not exists provider_approval_url text,
  add column if not exists activated_at timestamptz,
  add column if not exists last_provider_sync_at timestamptz;

create unique index if not exists billing_schedules_provider_subscription_uidx
  on public.billing_schedules (collection_provider, provider_subscription_id)
  where provider_subscription_id is not null;

alter table public.billing_invoices
  add column if not exists billing_schedule_id uuid references public.billing_schedules(id) on delete set null,
  add column if not exists collection_provider text check (collection_provider is null or collection_provider = 'paypal'),
  add column if not exists provider_payment_id text,
  add column if not exists provider_payment_status text;

create unique index if not exists billing_invoices_provider_payment_uidx
  on public.billing_invoices (collection_provider, provider_payment_id)
  where provider_payment_id is not null;

alter table public.user_app_subscriptions
  add column if not exists billing_provider text,
  add column if not exists provider_status text;

alter table public.user_app_subscriptions drop constraint if exists user_app_subscriptions_billing_provider_check;
alter table public.user_app_subscriptions add constraint user_app_subscriptions_billing_provider_check
  check (billing_provider is null or billing_provider in ('paypal', 'manual'));

create table if not exists public.billing_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('paypal', 'quickbooks')),
  provider_event_id text not null,
  event_type text not null,
  resource_id text,
  status text not null default 'processing' check (status in ('processing','completed','ignored','failed')),
  attempts integer not null default 1,
  payload jsonb not null default '{}'::jsonb,
  error_message text,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);
create index if not exists billing_provider_events_status_idx on public.billing_provider_events (provider, status, created_at);
alter table public.billing_provider_events enable row level security;
revoke all on public.billing_provider_events from anon, authenticated;

create table if not exists public.website_store_orders (
  id uuid primary key default gen_random_uuid(),
  website_id uuid not null references public.user_websites(id) on delete restrict,
  checkout_attempt_id uuid not null unique,
  customer_name text not null,
  customer_email text not null,
  shipping_address jsonb not null default '{}'::jsonb,
  items jsonb not null default '[]'::jsonb,
  total_cents bigint not null check (total_cents > 0),
  currency text not null default 'USD' check (currency = 'USD'),
  billing_provider text not null default 'quickbooks' check (billing_provider = 'quickbooks'),
  collection_provider text not null default 'paypal' check (collection_provider = 'paypal'),
  provider_order_id text unique,
  provider_capture_id text unique,
  provider_invoice_id text,
  provider_approval_url text,
  provider_status text,
  status text not null default 'pending' check (status in ('pending','paid','canceled','failed','refunded')),
  error_message text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists website_store_orders_website_idx on public.website_store_orders (website_id, created_at desc);
create index if not exists website_store_orders_status_idx on public.website_store_orders (status, created_at desc);
alter table public.website_store_orders enable row level security;
revoke all on public.website_store_orders from anon, authenticated;

create or replace function public.enforce_automatic_billing_activation()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.status = 'active' and new.collection_mode = 'automatic' then
    if new.collection_provider <> 'paypal'
      or new.provider_subscription_id is null
      or new.provider_status <> 'active' then
      raise exception 'AUTOPAY_PROVIDER_NOT_ACTIVE';
    end if;

    if new.fulfillment_type = 'tuition_payment' and not exists (
      select 1 from public.billing_migration_authorizations billing_auth
      where billing_auth.billing_schedule_id = new.id
        and billing_auth.status = 'approved'
        and billing_auth.authorization_scope = 'recurring_tuition'
    ) then
      raise exception 'AUTOPAY_AUTHORIZATION_NOT_APPROVED';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_automatic_billing_activation on public.billing_schedules;
create trigger enforce_automatic_billing_activation
before insert or update of status, collection_mode, collection_provider, provider_subscription_id, provider_status
on public.billing_schedules for each row execute function public.enforce_automatic_billing_activation();

comment on table public.website_store_orders is 'Website Builder commerce orders collected by PayPal and recorded in QuickBooks.';
comment on table public.billing_schedules is 'Elevate subscription authority: PayPal collection with QuickBooks accounting.';
