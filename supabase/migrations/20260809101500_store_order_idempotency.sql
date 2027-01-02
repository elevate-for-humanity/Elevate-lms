-- Canonical store checkout writes to store_orders + user_entitlements.
-- These indexes make Stripe/success retries safe and prevent duplicate access.
--
-- Replay repair (Jan 2, 2027): both index creations are guarded on the
-- indexed columns existing. In the filed migration chain,
-- store_orders.stripe_session_id is only ever recorded by the Dec-28
-- production-definition record (20261228180000), which replays AFTER
-- this version, and it was renamed away by the Dec-31 Stripe
-- eradication — so the unguarded statement fails every fresh replay
-- with 42703 (proven by the Supabase Preview replay on 73730309,
-- statement 0). Where the column exists (as it did in production when
-- the twin version 20260809111530 was applied), the index is created
-- exactly as written.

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
