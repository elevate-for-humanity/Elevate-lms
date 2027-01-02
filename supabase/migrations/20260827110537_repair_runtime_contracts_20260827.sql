-- 20260827110537_repair_runtime_contracts_20260827: record of the migration applied to production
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

-- Align live runtime contracts without recreating canonical tables.

ALTER TABLE public.webhook_events_processed
  DROP CONSTRAINT IF EXISTS webhook_events_processed_provider_check;
ALTER TABLE public.webhook_events_processed
  ADD CONSTRAINT webhook_events_processed_provider_check
  CHECK (provider IN (
    'stripe',
    'sezzle',
    'affirm',
    'jotform',
    'calendly',
    'resend',
    'sendgrid-inbound'
  ));

CREATE INDEX IF NOT EXISTS idx_product_images_product_id
  ON public.product_images(product_id);

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.product_images'::regclass
      AND contype = 'f'
      AND confrelid = 'public.products'::regclass
      AND conkey = ARRAY[
        (SELECT attnum::smallint
         FROM pg_attribute
         WHERE attrelid = 'public.product_images'::regclass
           AND attname = 'product_id')
      ]
  ) THEN
    ALTER TABLE public.product_images
      ADD CONSTRAINT product_images_product_id_fkey
      FOREIGN KEY (product_id)
      REFERENCES public.products(id)
      ON DELETE CASCADE;
  END IF;
END
$migration$;

-- The existing public_read RLS policy permits public catalog reads. The table
-- grant is the separate Data API permission required for that policy to run.
GRANT SELECT ON TABLE public.volunteer_opportunities TO anon;
