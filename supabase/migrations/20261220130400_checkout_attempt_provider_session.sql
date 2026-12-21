ALTER TABLE public.store_checkout_attempts
  ADD COLUMN IF NOT EXISTS provider_session_id text;
