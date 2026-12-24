-- Invicta commerce wiring (Elizabeth Greene, Dec 23, 2026).
--
-- Invicta is the public Dev Studio product: per-user subscriptions
-- (Personal $20 / Pro $60 / Invicta Business $120 per month), purchasable
-- credits on the existing wallet+ledger engine, a 14-day free trial whose
-- credits are ledger-granted, and clickwrap acceptance of the Invicta User
-- Agreement before any purchase or trial starts.
--
-- Canonical plan source: public.subscription_plans (this seed). No code
-- module may carry a second Invicta price list; the store products below
-- mirror the same prices because the cart re-prices from the products
-- table, and both are pinned by tests/unit/invicta-commerce.test.ts.
--
-- Ledger discipline (her rule: no claim without a ledger row): every
-- credit movement — purchase, subscription allowance, trial grant — goes
-- through grant_app_credits / ensure_app_trial_wallet and writes a
-- user_app_credit_ledger row in the same transaction as the balance change.

-- ─── Products carry fulfillment metadata ───────────────────────────────────

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

-- ─── Invicta plan catalog (the subscription foundation) ────────────────────

INSERT INTO public.features (code, name, description) VALUES
  ('dev_studio', 'Dev Studio', 'The Invicta autonomous coding studio (PARIS-led builds, repairs, and deploys).'),
  ('ai_agents', 'AI agent team', 'PARIS, ELLIE, LIZZY, and ZORA working as one autonomous agent.'),
  ('priority_queue', 'Priority queue', 'Jobs run ahead of the standard queue on the 32B engine.'),
  ('tuned_adapters', 'Tuned adapters', 'Earliest access to adapters tuned on real-world work.'),
  ('priority_support', 'Priority support', 'Priority email support and an onboarding call.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.subscription_plans (slug, name, monthly_price, annual_price, limits, sort_order) VALUES
  (
    'invicta-personal',
    'Invicta Personal',
    20,
    NULL,
    '{"app_slug": "invicta", "credits_monthly": 60, "parallel_sessions": 1, "codebase_repos": 1, "replay_retention_days": 30, "live_apps": 1}'::jsonb,
    10
  ),
  (
    'invicta-pro',
    'Invicta Pro',
    60,
    NULL,
    '{"app_slug": "invicta", "credits_monthly": 250, "parallel_sessions": 3, "codebase_repos": 5, "replay_retention_days": 365, "live_apps": 5}'::jsonb,
    11
  ),
  (
    'invicta-business',
    'Invicta Business',
    120,
    NULL,
    '{"app_slug": "invicta", "credits_monthly": 700, "parallel_sessions": 10, "codebase_repos": 25, "replay_retention_days": null, "live_apps": 25, "pooled_credits": true}'::jsonb,
    12
  )
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  monthly_price = EXCLUDED.monthly_price,
  annual_price = EXCLUDED.annual_price,
  limits = EXCLUDED.limits,
  sort_order = EXCLUDED.sort_order,
  active = true,
  updated_at = now();

INSERT INTO public.plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM public.subscription_plans p, public.features f
WHERE p.slug = 'invicta-personal' AND f.code IN ('dev_studio', 'ai_agents')
ON CONFLICT DO NOTHING;

INSERT INTO public.plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM public.subscription_plans p, public.features f
WHERE p.slug = 'invicta-pro' AND f.code IN ('dev_studio', 'ai_agents', 'priority_queue')
ON CONFLICT DO NOTHING;

INSERT INTO public.plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM public.subscription_plans p, public.features f
WHERE p.slug = 'invicta-business' AND f.code IN (
  'dev_studio', 'ai_agents', 'priority_queue', 'tuned_adapters', 'priority_support'
)
ON CONFLICT DO NOTHING;

-- ─── Store products: Invicta plans + credit packs ──────────────────────────
-- The website cart re-prices from this table at checkout; subscription
-- products get their recurring billing_schedule on verified payment and
-- renewals are invoiced by the recurring sweep (QuickBooks manual invoice).

INSERT INTO public.products (
  slug, name, description, short_description, price, price_cents, type,
  category, billing_type, recurring_interval, currency, is_active,
  track_inventory, requires_shipping, requires_approval, sort_order, metadata
) VALUES
  (
    'invicta-personal', 'Invicta Personal',
    'Invicta autonomous coding studio — Personal plan. 60 build credits a month, 1 parallel session, 1 codebase index.',
    'Invicta Personal — $20/mo', 20, 2000, 'subscription',
    'invicta', 'subscription', 'month', 'USD', true,
    false, false, false, 10,
    '{"app_slug": "invicta", "kind": "subscription", "plan_slug": "invicta-personal"}'::jsonb
  ),
  (
    'invicta-pro', 'Invicta Pro',
    'Invicta autonomous coding studio — Pro plan. 250 build credits a month, 3 parallel sessions, 5 codebase indexes, priority queue.',
    'Invicta Pro — $60/mo', 60, 6000, 'subscription',
    'invicta', 'subscription', 'month', 'USD', true,
    false, false, false, 11,
    '{"app_slug": "invicta", "kind": "subscription", "plan_slug": "invicta-pro"}'::jsonb
  ),
  (
    'invicta-business', 'Invicta Business',
    'Invicta autonomous coding studio — Business plan. 700 pooled build credits a month, 10 parallel sessions, 25 codebase indexes, priority queue and support.',
    'Invicta Business — $120/mo', 120, 12000, 'subscription',
    'invicta', 'subscription', 'month', 'USD', true,
    false, false, false, 12,
    '{"app_slug": "invicta", "kind": "subscription", "plan_slug": "invicta-business"}'::jsonb
  ),
  (
    'invicta-credits-25', 'Invicta Credits — 25',
    '25 Invicta build credits, added to your Invicta credit wallet. Credits are spent by studio jobs and never expire while your account is open.',
    '25 Invicta credits', 25, 2500, 'digital',
    'invicta-credits', 'one_time', NULL, 'USD', true,
    false, false, false, 20,
    '{"app_slug": "invicta", "kind": "credit_pack", "credits": 25}'::jsonb
  ),
  (
    'invicta-credits-100', 'Invicta Credits — 100',
    '100 Invicta build credits, added to your Invicta credit wallet. Credits are spent by studio jobs and never expire while your account is open.',
    '100 Invicta credits', 100, 10000, 'digital',
    'invicta-credits', 'one_time', NULL, 'USD', true,
    false, false, false, 21,
    '{"app_slug": "invicta", "kind": "credit_pack", "credits": 100}'::jsonb
  ),
  (
    'invicta-credits-250', 'Invicta Credits — 250',
    '250 Invicta build credits, added to your Invicta credit wallet. Credits are spent by studio jobs and never expire while your account is open.',
    '250 Invicta credits', 250, 25000, 'digital',
    'invicta-credits', 'one_time', NULL, 'USD', true,
    false, false, false, 22,
    '{"app_slug": "invicta", "kind": "credit_pack", "credits": 250}'::jsonb
  )
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  short_description = EXCLUDED.short_description,
  price = EXCLUDED.price,
  price_cents = EXCLUDED.price_cents,
  type = EXCLUDED.type,
  category = EXCLUDED.category,
  billing_type = EXCLUDED.billing_type,
  recurring_interval = EXCLUDED.recurring_interval,
  currency = EXCLUDED.currency,
  is_active = true,
  metadata = EXCLUDED.metadata,
  sort_order = EXCLUDED.sort_order;

-- ─── Trial grants write a ledger row ───────────────────────────────────────
-- Replaces the 20260811114500 definition. Behavior is unchanged except the
-- first grant now inserts the matching user_app_credit_ledger row in the
-- same transaction: a wallet balance may never exist without its row.

create or replace function public.ensure_app_trial_wallet(
  p_user_id uuid,
  p_app_slug text,
  p_trial_credits integer default 500
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
  v_role text := auth.role();
  v_granted integer := greatest(p_trial_credits, 0);
  v_inserted boolean := false;
begin
  if v_role is distinct from 'service_role' then
    if auth.uid() is null or auth.uid() <> p_user_id then
      raise exception 'not authorized';
    end if;
  end if;

  insert into public.user_app_credit_wallets (
    user_id, app_slug, balance, lifetime_granted, lifetime_used
  ) values (
    p_user_id, p_app_slug, v_granted, v_granted, 0
  )
  on conflict (user_id, app_slug) do nothing;

  v_inserted := found;

  select balance into v_balance
  from public.user_app_credit_wallets
  where user_id = p_user_id and app_slug = p_app_slug;

  if v_inserted and v_granted > 0 then
    insert into public.user_app_credit_ledger (
      user_id, app_slug, operation, credits_delta, balance_after, source, metadata
    ) values (
      p_user_id, p_app_slug, 'trial_grant', v_granted, coalesce(v_balance, v_granted),
      'trial', '{"grant": "trial"}'::jsonb
    );
  end if;

  return coalesce(v_balance, 0);
end;
$$;

revoke all on function public.ensure_app_trial_wallet(uuid, text, integer) from public, anon;
grant execute on function public.ensure_app_trial_wallet(uuid, text, integer) to authenticated, service_role;

-- ─── The missing half of the wallet: a grant/purchase RPC ──────────────────
-- Every credit that enters a wallet — purchase, subscription allowance,
-- manual adjustment — lands here, so every balance has its ledger row.
-- p_idempotency_key makes payment-fulfillment retries safe: a replayed
-- grant returns the current balance without granting twice.

create or replace function public.grant_app_credits(
  p_user_id uuid,
  p_app_slug text,
  p_credits integer,
  p_operation text,
  p_source text default 'purchase',
  p_metadata jsonb default '{}'::jsonb,
  p_idempotency_key text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance integer;
  v_role text := auth.role();
begin
  if v_role is distinct from 'service_role' then
    if auth.uid() is null or auth.uid() <> p_user_id then
      raise exception 'not authorized';
    end if;
  end if;

  if p_credits is null or p_credits <= 0 then
    select w.balance into v_balance
    from public.user_app_credit_wallets w
    where w.user_id = p_user_id and w.app_slug = p_app_slug;
    return coalesce(v_balance, 0);
  end if;

  insert into public.user_app_credit_wallets (
    user_id, app_slug, balance, lifetime_granted, lifetime_used
  ) values (
    p_user_id, p_app_slug, 0, 0, 0
  )
  on conflict (user_id, app_slug) do nothing;

  select w.balance into v_balance
  from public.user_app_credit_wallets w
  where w.user_id = p_user_id and w.app_slug = p_app_slug
  for update;

  if p_idempotency_key is not null and exists (
    select 1 from public.user_app_credit_ledger l
    where l.user_id = p_user_id and l.app_slug = p_app_slug
      and l.metadata ->> 'idempotency_key' = p_idempotency_key
  ) then
    return coalesce(v_balance, 0);
  end if;

  update public.user_app_credit_wallets
  set balance = balance + p_credits,
      lifetime_granted = lifetime_granted + p_credits,
      updated_at = now()
  where user_id = p_user_id and app_slug = p_app_slug
  returning balance into v_balance;

  insert into public.user_app_credit_ledger (
    user_id, app_slug, operation, credits_delta, balance_after, source, metadata
  ) values (
    p_user_id,
    p_app_slug,
    p_operation,
    p_credits,
    v_balance,
    p_source,
    coalesce(p_metadata, '{}'::jsonb) ||
      case when p_idempotency_key is not null
        then jsonb_build_object('idempotency_key', p_idempotency_key)
        else '{}'::jsonb end
  );

  return v_balance;
end;
$$;

revoke all on function public.grant_app_credits(uuid, text, integer, text, text, jsonb, text) from public, anon;
grant execute on function public.grant_app_credits(uuid, text, integer, text, text, jsonb, text) to authenticated, service_role;

-- ─── Paid Invicta subscriptions ride the proven per-app delivery ───────────
-- Same function as 20261220130100, with one change: app 'invicta' is
-- admitted and its plan id is validated against the subscription_plans
-- catalog (data-driven) instead of the legacy plan-id list. The legacy
-- apps keep their exact prior validation.

CREATE OR REPLACE FUNCTION public.apply_paid_individual_app_subscription(p_invoice_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE invoice public.billing_invoices; buyer uuid; app text; selected_plan text; ending timestamptz; snapshot jsonb; prior jsonb; subscription_ref text;
BEGIN
 SELECT * INTO invoice FROM public.billing_invoices WHERE id=p_invoice_id AND status='paid' AND provider IN ('quickbooks','paypal')
 AND fulfillment_type='individual_app_subscription' AND paid_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Verified paid app receipt required'; END IF;
 buyer:=(invoice.fulfillment_payload->>'user_id')::uuid; app:=invoice.fulfillment_payload->>'app_slug'; selected_plan:=invoice.fulfillment_payload->>'plan_id';
 IF buyer IS NULL OR app IS NULL OR selected_plan IS NULL OR COALESCE(invoice.total_cents,0)<=0
 THEN RAISE EXCEPTION 'Invalid paid app receipt'; END IF;
 IF app = 'invicta' THEN
   IF NOT EXISTS (SELECT 1 FROM public.subscription_plans p WHERE p.slug = selected_plan AND p.active)
   THEN RAISE EXCEPTION 'Invalid paid app receipt'; END IF;
 ELSIF app NOT IN ('website-builder','sam-gov','grants') OR selected_plan NOT IN ('starter','professional','enterprise')
 THEN RAISE EXCEPTION 'Invalid paid app receipt'; END IF;
 snapshot:=jsonb_build_object('user_id',buyer,'app_slug',app,'plan_id',selected_plan,'paid_at',invoice.paid_at,'total_cents',invoice.total_cents,'provider',invoice.provider);
 PERFORM pg_advisory_xact_lock(hashtextextended(buyer::text||':'||app,0));
 SELECT receipt INTO prior FROM public.individual_app_deliveries WHERE invoice_id=p_invoice_id;
 IF FOUND THEN IF prior IS DISTINCT FROM snapshot THEN RAISE EXCEPTION 'Paid app receipt changed after delivery'; END IF; RETURN; END IF;
 ending:=((invoice.paid_at AT TIME ZONE 'UTC')+interval '1 month') AT TIME ZONE 'UTC';
 subscription_ref:=CASE WHEN invoice.provider='paypal' THEN NULL ELSE 'schedule:user:'||buyer||':individual-app-'||app END;
 INSERT INTO public.user_app_subscriptions(user_id,app_slug,plan,status,trial_ends_at,current_period_start,current_period_end,billing_provider,provider_subscription_id,updated_at)
 VALUES(buyer,app,selected_plan,'active',NULL,invoice.paid_at,ending,invoice.provider,subscription_ref,invoice.paid_at)
 ON CONFLICT(user_id,app_slug) DO UPDATE SET plan=excluded.plan,status='active',trial_ends_at=NULL,
 current_period_start=excluded.current_period_start,current_period_end=excluded.current_period_end,billing_provider=excluded.billing_provider,provider_subscription_id=excluded.provider_subscription_id,updated_at=excluded.updated_at
 WHERE public.user_app_subscriptions.current_period_start IS NULL OR public.user_app_subscriptions.current_period_start<excluded.current_period_start;
 INSERT INTO public.individual_app_deliveries(invoice_id,user_id,app_slug,receipt) VALUES(p_invoice_id,buyer,app,snapshot);
END $$;

-- ─── The Invicta User Agreement is a registered, versioned agreement ──────

INSERT INTO public.agreement_versions (agreement_type, version, current_version, document_url)
VALUES ('invicta_user_agreement', '1.0', '1.0', '/legal/invicta-user-agreement')
ON CONFLICT (agreement_type, version) DO NOTHING;
