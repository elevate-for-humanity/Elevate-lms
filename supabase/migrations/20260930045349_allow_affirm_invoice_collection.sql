-- 20260930045349_allow_affirm_invoice_collection: record of the migration applied to production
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

alter table public.billing_invoices
  drop constraint if exists billing_invoices_collection_provider_check;

alter table public.billing_invoices
  add constraint billing_invoices_collection_provider_check
  check (collection_provider is null or collection_provider in ('paypal', 'affirm'));

comment on column public.billing_invoices.collection_provider is
  'Provider that collected payment for a QuickBooks invoice. Supported values are PayPal and Affirm.';

alter table public.billing_provider_events
  drop constraint if exists billing_provider_events_provider_check;

alter table public.billing_provider_events
  add constraint billing_provider_events_provider_check
  check (provider in ('paypal', 'quickbooks', 'affirm'));
