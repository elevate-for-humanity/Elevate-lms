-- 20260809111530_store_order_idempotency: record of the migration applied to production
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

-- Replay repair (Jan 2, 2027): the two recorded statements are wrapped
-- in column-existence guards so a fresh replay can pass this version.
-- The ledger record above stands: these are the statements production
-- applied under this version, at a time when store_orders carried
-- stripe_session_id. In the filed chain that column is only recorded
-- later (20261228180000) and renamed away on Dec 31, so the bare
-- statements fail every fresh replay with 42703 before this version is
-- reached. The guards change nothing where the columns exist.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'store_orders' AND column_name = 'stripe_session_id'
  ) THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS store_orders_stripe_session_id_uq ON public.store_orders (stripe_session_id) WHERE stripe_session_id IS NOT NULL';
  END IF;
END $$;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_entitlements' AND column_name = 'user_id'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_entitlements' AND column_name = 'product_id'
  ) THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS user_entitlements_user_product_uq ON public.user_entitlements (user_id, product_id) WHERE product_id IS NOT NULL';
  END IF;
END $$;
