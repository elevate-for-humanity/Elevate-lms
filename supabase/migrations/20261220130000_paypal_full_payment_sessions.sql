CREATE TABLE IF NOT EXISTS public.full_payment_checkout_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_id text NOT NULL UNIQUE,
  checkout_attempt_id text NOT NULL UNIQUE,
  surface text NOT NULL,
  customer_external_key text NOT NULL,
  customer_email text NOT NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (upper(currency) = 'USD'),
  provider text NOT NULL DEFAULT 'paypal' CHECK (provider = 'paypal'),
  provider_session_id text UNIQUE,
  provider_payment_id text,
  checkout_url text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','cancelled')),
  fulfillment_type text NOT NULL,
  fulfillment_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.full_payment_checkout_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.full_payment_checkout_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.full_payment_checkout_sessions TO service_role;
CREATE INDEX IF NOT EXISTS full_payment_checkout_sessions_pending_idx
  ON public.full_payment_checkout_sessions (status, created_at);

CREATE TABLE IF NOT EXISTS public.meri_gold_round_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_id text NOT NULL UNIQUE,
  billing_invoice_id uuid UNIQUE REFERENCES public.billing_invoices(id),
  customer_email text NOT NULL,
  shipping_address jsonb NOT NULL,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  provider_order_id text NOT NULL,
  provider_payment_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','refund_review')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.meri_gold_round_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.meri_gold_round_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.meri_gold_round_orders TO service_role;

ALTER TABLE public.billing_invoices DROP CONSTRAINT IF EXISTS billing_invoices_provider_check;
ALTER TABLE public.billing_invoices
  ADD CONSTRAINT billing_invoices_provider_check CHECK (provider IN ('quickbooks','paypal','stripe'));
