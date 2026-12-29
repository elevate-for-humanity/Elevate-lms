-- Apply after 20261229042400 in isolated QA. Keep workbook functions intact.
-- Restore the trial guard while retaining the single ledger-backed grant.
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM private.qa_environment_identity WHERE project_ref = 'isdgjcdabhxxozarmxta') THEN
    RAISE EXCEPTION 'QA identity mismatch';
  END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.ensure_app_trial_wallet(uuid,text,integer)'::regprocedure)
       IS DISTINCT FROM 'b0f23b0b34fbc098748f68efa063d166'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'rpc_private.ensure_app_trial_wallet(uuid,text,integer)'::regprocedure)
       IS DISTINCT FROM 'c5a318bd58d891f036f11c4c668d381b' THEN
    RAISE EXCEPTION 'Wallet functions have changed since QA parity review';
  END IF;
END;
$guard$;

CREATE OR REPLACE FUNCTION rpc_private.ensure_app_trial_wallet(
  p_user_id uuid, p_app_slug text, p_trial_credits integer DEFAULT 500
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $wallet$
DECLARE
  v_grant integer;
  v_balance integer;
BEGIN
  IF auth.role() = 'service_role' THEN
    v_grant := greatest(p_trial_credits, 0);
  ELSE
    IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
    END IF;
    -- Browser amounts never determine the grant. Both Invicta purses
    -- belong to one subscription (lib/invicta/credit-policy.ts).
    v_grant := CASE p_app_slug
      WHEN 'website-builder' THEN 500
      WHEN 'invicta' THEN 20
      WHEN 'invicta-work' THEN 5
    END;
    IF v_grant IS NULL OR NOT EXISTS (
      SELECT FROM public.user_app_subscriptions s
      WHERE s.user_id = p_user_id
        AND s.app_slug = CASE WHEN p_app_slug = 'invicta-work' THEN 'invicta' ELSE p_app_slug END
        AND s.status = 'trial' AND s.trial_ends_at > now()
        AND (s.current_period_start IS NULL OR s.current_period_start <= now())
    ) THEN
      RAISE EXCEPTION 'active trial required' USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.user_app_credit_wallets(user_id, app_slug, balance, lifetime_granted, lifetime_used)
  VALUES (p_user_id, p_app_slug, v_grant, v_grant, 0)
  ON CONFLICT (user_id, app_slug) DO NOTHING;
  IF FOUND AND v_grant > 0 THEN
    INSERT INTO public.user_app_credit_ledger(user_id, app_slug, operation, credits_delta, balance_after, source, metadata)
    VALUES (p_user_id, p_app_slug, 'trial_grant', v_grant, v_grant, 'trial', '{"grant":"trial"}'::jsonb);
  END IF;
  SELECT balance INTO v_balance FROM public.user_app_credit_wallets
    WHERE user_id = p_user_id AND app_slug = p_app_slug;
  RETURN coalesce(v_balance, 0);
END;
$wallet$;

CREATE OR REPLACE FUNCTION public.ensure_app_trial_wallet(
  p_user_id uuid, p_app_slug text, p_trial_credits integer DEFAULT 500
) RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $rpc$ SELECT rpc_private.ensure_app_trial_wallet($1, $2, $3) $rpc$;

REVOKE ALL ON FUNCTION public.ensure_app_trial_wallet(uuid,text,integer),
  rpc_private.ensure_app_trial_wallet(uuid,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_app_trial_wallet(uuid,text,integer),
  rpc_private.ensure_app_trial_wallet(uuid,text,integer) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
