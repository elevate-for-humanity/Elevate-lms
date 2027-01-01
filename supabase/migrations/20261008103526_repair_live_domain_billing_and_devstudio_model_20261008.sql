-- 20261008103526_repair_live_domain_billing_and_devstudio_model_20261008: record of the migration applied to production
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

ALTER TABLE public.website_domains ADD COLUMN IF NOT EXISTS billing_provider text, ADD COLUMN IF NOT EXISTS provider_invoice_id text; ALTER TABLE public.devstudio_chat_log ADD COLUMN IF NOT EXISTS model text; CREATE UNIQUE INDEX IF NOT EXISTS website_domains_provider_invoice_unique ON public.website_domains (billing_provider, provider_invoice_id) WHERE provider_invoice_id IS NOT NULL;
