-- 20261001065049_wire_standalone_financing_and_capital_guide: record of the migration applied to production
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

create unique index if not exists payments_provider_internal_order_uidx
  on public.payments (provider, internal_order_id)
  where internal_order_id is not null;

create unique index if not exists payments_provider_order_uidx
  on public.payments (provider, provider_order_id)
  where provider_order_id is not null;

insert into public.products (
  slug,
  name,
  description,
  short_description,
  price,
  price_cents,
  type,
  category,
  image_url,
  is_active,
  billing_type,
  currency,
  catalog_group,
  features,
  track_inventory,
  requires_shipping
)
values (
  'capital-readiness-guide',
  'The Elevate Capital Readiness Guide',
  'A practical digital guide for organizing financial records, strengthening lender readiness, and preparing a clear capital request.',
  'Prepare a documented, lender-ready capital request.',
  39,
  3900,
  'digital',
  'resources',
  '/images/pages/shop-hero.webp',
  true,
  'one_time',
  'usd',
  'store',
  array[
    'Capital-readiness checklist',
    'Document preparation guide',
    'Funding request worksheet',
    'Digital delivery after verified payment'
  ]::text[],
  false,
  false
)
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  short_description = excluded.short_description,
  price = excluded.price,
  price_cents = excluded.price_cents,
  type = excluded.type,
  category = excluded.category,
  image_url = excluded.image_url,
  is_active = excluded.is_active,
  billing_type = excluded.billing_type,
  currency = excluded.currency,
  catalog_group = excluded.catalog_group,
  features = excluded.features,
  track_inventory = excluded.track_inventory,
  requires_shipping = excluded.requires_shipping;
