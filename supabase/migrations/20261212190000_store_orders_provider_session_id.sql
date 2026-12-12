-- Store orders: provider_session_id (2026-12-12)
--
-- The PayPal store checkout path records the provider's order/session id on
-- the order (cart-checkout creates it, the PayPal capture route reads it back,
-- and lib/store/finalize-paypal-store-order.ts verifies and updates it), but
-- no migration ever added the column to store_orders — the schema drift gate
-- flagged all three call sites as unknown-column drift. The PR migration
-- 20261212180000 added the sibling provider columns (provider_payment_id,
-- confirmation_token, guest identity) and missed this one.
--
-- Additive and idempotent only.

ALTER TABLE public.store_orders
  ADD COLUMN IF NOT EXISTS provider_session_id text;

CREATE INDEX IF NOT EXISTS store_orders_provider_session_id_idx
  ON public.store_orders (provider_session_id)
  WHERE provider_session_id IS NOT NULL;
