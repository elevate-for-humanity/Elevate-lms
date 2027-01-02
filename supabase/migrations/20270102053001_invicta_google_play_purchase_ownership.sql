-- Purchase tokens are verified against Google before this service-only claim.
-- Claim before fulfillment, so concurrent restores cannot grant to two users.
BEGIN;

CREATE TABLE IF NOT EXISTS public.invicta_play_purchase_claims (
  token_key text PRIMARY KEY CHECK (token_key ~ '^[a-f0-9]{64}$'),
  purchase_token text NOT NULL CHECK (octet_length(purchase_token) BETWEEN 1 AND 4096),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id text NOT NULL CHECK (product_id IN (
    'invicta_personal_monthly', 'invicta_pro_monthly', 'invicta_business_monthly'
  )),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invicta_play_purchase_claims_user_id_idx
  ON public.invicta_play_purchase_claims(user_id);
ALTER TABLE public.invicta_play_purchase_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invicta_play_purchase_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.invicta_play_purchase_claims TO service_role;

-- Add only the intended provider without discarding an environment's existing
-- provider restrictions or changing existing subscription/payment records.
DO $migration$
DECLARE existing_expression text;
BEGIN
  SELECT pg_get_expr(conbin, conrelid) INTO existing_expression
    FROM pg_constraint
    WHERE conrelid = 'public.user_app_subscriptions'::regclass
      AND conname = 'user_app_subscriptions_billing_provider_check';
  IF existing_expression IS NULL THEN
    RAISE EXCEPTION 'Expected billing provider constraint is missing';
  END IF;
  IF position(quote_literal('google_play') IN existing_expression) = 0 THEN
    ALTER TABLE public.user_app_subscriptions
      DROP CONSTRAINT user_app_subscriptions_billing_provider_check;
    EXECUTE format('ALTER TABLE public.user_app_subscriptions ADD CONSTRAINT user_app_subscriptions_billing_provider_check CHECK ((%s) OR billing_provider = %L)',
      existing_expression, 'google_play');
  END IF;
END
$migration$;

COMMIT;
