-- Remove Stripe from apply_platform_subscription provider validation
-- (owner directive, Dec 24, 2026: "Stripe should be in our systems nowhere";
--  billing runs on QuickBooks + PayPal only).
--
-- Body is byte-identical to the current live definition recorded in
-- supabase/migrations/20261206212100_preserve_paid_store_renewal_coverage.sql
-- (which superseded 20261031165408; no later migration redefines this
-- function) with exactly one change: the provider allow-list
-- ('quickbooks', 'stripe') -> ('quickbooks', 'paypal').
-- Grants/revokes from the same source migration are preserved verbatim.
-- No data is touched: live user_app_subscriptions billing_provider values are
-- only 'manual' (1) and NULL (9) — zero 'stripe' rows (verified Dec 24, 2026).

CREATE OR REPLACE FUNCTION public.apply_platform_subscription(
  p_tenant_id uuid,
  p_organization_id uuid,
  p_plan_slug text,
  p_interval text,
  p_provider text,
  p_subscription_id text,
  p_customer_id text,
  p_period_start timestamptz,
  p_period_end timestamptz,
  p_addon_codes text[],
  p_license_tier text,
  p_customer_email text DEFAULT NULL,
  p_status text DEFAULT 'active',
  p_cancel_at_period_end boolean DEFAULT false,
  p_delivery_key text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_plan public.subscription_plans%ROWTYPE;
  v_codes text[];
  v_features text[];
  v_limits jsonb;
  v_email text;
  v_has_access boolean;
  v_now timestamptz := now();
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_tenant_id::text, 0));
  -- Serialize retries and simultaneous plan changes for this tenant.
  PERFORM 1 FROM public.organizations
    WHERE id = p_organization_id AND tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Billing organization does not belong to this workspace'; END IF;
  IF p_delivery_key IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.platform_subscription_deliveries WHERE delivery_key = p_delivery_key) THEN
      IF NOT EXISTS (SELECT 1 FROM public.platform_subscription_deliveries
        WHERE delivery_key = p_delivery_key AND tenant_id = p_tenant_id AND organization_id = p_organization_id) THEN
        RAISE EXCEPTION 'Delivery key belongs to another workspace';
      END IF;
      RETURN false;
    END IF;
    INSERT INTO public.platform_subscription_deliveries(delivery_key, tenant_id, organization_id)
      VALUES (p_delivery_key, p_tenant_id, p_organization_id);
  END IF;
  IF p_interval NOT IN ('month', 'year') OR p_interval IS NULL THEN
    RAISE EXCEPTION 'Invalid subscription interval';
  END IF;
  IF p_provider NOT IN ('quickbooks', 'paypal') OR p_provider IS NULL THEN
    RAISE EXCEPTION 'Unsupported billing provider';
  END IF;
  IF p_status NOT IN ('active', 'trialing', 'past_due', 'unpaid', 'canceled') OR p_status IS NULL THEN
    RAISE EXCEPTION 'Invalid subscription status';
  END IF;
  IF p_status IN ('active', 'trialing') AND (p_period_end IS NULL OR p_period_start IS NULL) THEN
    RAISE EXCEPTION 'Subscription period end and start are required';
  END IF;
  IF p_status IN ('active', 'trialing') AND NULLIF(trim(p_subscription_id), '') IS NULL THEN
    RAISE EXCEPTION 'Provider subscription identity is required';
  END IF;
  IF p_period_start IS NOT NULL AND p_period_end <= p_period_start THEN
    RAISE EXCEPTION 'Subscription period end must follow its start';
  END IF;
  -- The paid worker delivers one invoice at a time. A shorter renewal must
  -- never overwrite longer coverage already delivered for the same features.
  -- The tenant lock above also serializes overlapping fulfillment workers.
  IF p_provider='quickbooks' AND p_status='active' AND p_delivery_key LIKE 'invoice:%'
     AND p_subscription_id='schedule:' || p_organization_id::text || ':platform-subscription' THEN
    SELECT greatest(p_period_end, max(((receipt.paid_at AT TIME ZONE 'UTC') +
      CASE receipt.fulfillment_payload->>'billing_interval'
        WHEN 'annual' THEN interval '1 year' WHEN 'monthly' THEN interval '1 month' END) AT TIME ZONE 'UTC'))
      INTO p_period_end
      FROM public.billing_invoices receipt
      JOIN public.platform_subscription_deliveries delivered
        ON delivered.delivery_key='invoice:' || receipt.id::text AND delivered.delivery_key<>p_delivery_key
        AND delivered.organization_id=p_organization_id AND delivered.tenant_id=p_tenant_id
      WHERE receipt.provider='quickbooks' AND receipt.status='paid' AND receipt.paid_at IS NOT NULL
        AND nullif(receipt.provider_invoice_id,'') IS NOT NULL AND receipt.total_cents>0
        AND receipt.fulfillment_type='platform_subscription'
        AND receipt.customer_external_key='organization:' || p_organization_id::text
        AND receipt.fulfillment_payload->>'amount_cents'=receipt.total_cents::text
        AND receipt.fulfillment_payload->>'organization_id'=p_organization_id::text
        AND receipt.fulfillment_payload->>'tenant_id'=p_tenant_id::text
        AND receipt.fulfillment_payload->>'plan_id'=p_plan_slug
        AND jsonb_typeof(coalesce(receipt.fulfillment_payload->'addon_codes','[]'::jsonb))='array'
        AND coalesce(receipt.fulfillment_payload->'addon_codes','[]'::jsonb) @> to_jsonb(coalesce(p_addon_codes,'{}'::text[]))
        AND coalesce(receipt.fulfillment_payload->'addon_codes','[]'::jsonb) <@ to_jsonb(coalesce(p_addon_codes,'{}'::text[]));
  END IF;
  v_has_access := p_status IN ('active', 'trialing') AND p_period_end > v_now;
  v_has_access := COALESCE(v_has_access, false);
  SELECT * INTO STRICT v_plan FROM public.subscription_plans
    WHERE slug = p_plan_slug AND (active OR NOT v_has_access);
  IF p_license_tier IS DISTINCT FROM (v_plan.slug || CASE WHEN p_interval = 'year' THEN '_annual' ELSE '_monthly' END) THEN
    RAISE EXCEPTION 'License tier must match the purchased plan';
  END IF;
  SELECT COALESCE(array_agg(DISTINCT code ORDER BY code), '{}'::text[])
    INTO v_codes FROM unnest(CASE WHEN v_has_access THEN COALESCE(p_addon_codes, '{}'::text[]) ELSE '{}'::text[] END) AS code;
  IF EXISTS (SELECT 1 FROM unnest(v_codes) AS requested(code)
    WHERE NOT EXISTS (SELECT 1 FROM public.saas_addon_catalog c WHERE c.code = requested.code AND c.active)) THEN
    RAISE EXCEPTION 'Purchased add-on is unavailable';
  END IF;

  SELECT array_agg(DISTINCT CASE f.code WHEN 'bookings' THEN 'booking'
    WHEN 'automation' THEN 'automations' WHEN 'ai' THEN 'ai_advanced' ELSE f.code END)
    INTO v_features FROM public.plan_features pf JOIN public.features f ON f.id = pf.feature_id
    WHERE pf.plan_id = v_plan.id;
  IF v_has_access AND COALESCE(cardinality(v_features), 0) = 0 THEN
    RAISE EXCEPTION 'Plan has no configured capabilities';
  END IF;
  SELECT array_agg(DISTINCT feature ORDER BY feature) INTO v_features FROM (
    SELECT unnest(v_features) AS feature
    UNION ALL
    SELECT unnest(c.feature_codes) FROM public.saas_addon_catalog c WHERE c.code = ANY(v_codes)
  ) capabilities;
  IF NOT v_has_access THEN v_features := '{}'::text[]; END IF;
  v_limits := COALESCE(v_plan.limits, '{}'::jsonb);
  IF 'additional-user' = ANY(v_codes) THEN
    v_limits := jsonb_set(v_limits, '{users}', to_jsonb(COALESCE((v_limits->>'users')::int, 0) + 1));
  END IF;
  IF 'additional-location' = ANY(v_codes) THEN
    v_limits := jsonb_set(v_limits, '{locations}', to_jsonb(COALESCE((v_limits->>'locations')::int, 0) + 1));
  END IF;
  IF 'additional-storage' = ANY(v_codes) THEN
    v_limits := jsonb_set(v_limits, '{storageGb}', to_jsonb(COALESCE((v_limits->>'storageGb')::int, 0) + 100));
  END IF;

  IF NOT v_has_access THEN v_limits := '{"users":0}'::jsonb; END IF;

  INSERT INTO public.organization_subscriptions (
    organization_id, plan_id, plan_type, billing_interval, status, billing_provider,
    provider_subscription_id, provider_customer_id, current_period_start, current_period_end,
    cancel_at_period_end, canceled_at, metadata, updated_at
  ) VALUES (p_organization_id, v_plan.id, v_plan.slug, p_interval, p_status, p_provider,
    p_subscription_id, p_customer_id, p_period_start, p_period_end, p_cancel_at_period_end, CASE WHEN p_status = 'canceled' THEN v_now ELSE NULL END,
    jsonb_build_object('tenant_id', p_tenant_id, 'plan_slug', p_plan_slug, 'addon_slugs', v_codes), v_now)
  ON CONFLICT (organization_id) DO UPDATE SET
    plan_id = EXCLUDED.plan_id, plan_type = EXCLUDED.plan_type,
    billing_interval = EXCLUDED.billing_interval, status = EXCLUDED.status,
    billing_provider = EXCLUDED.billing_provider, provider_subscription_id = EXCLUDED.provider_subscription_id,
    provider_customer_id = EXCLUDED.provider_customer_id, current_period_start = EXCLUDED.current_period_start,
    current_period_end = EXCLUDED.current_period_end, cancel_at_period_end = EXCLUDED.cancel_at_period_end, canceled_at = EXCLUDED.canceled_at,
    metadata = EXCLUDED.metadata, updated_at = EXCLUDED.updated_at;

  UPDATE public.addon_subscriptions SET active = false, canceled_at = v_now, updated_at = v_now
    WHERE organization_id = p_tenant_id;
  UPDATE public.organization_addons SET status = 'inactive', canceled_at = v_now, updated_at = v_now
    WHERE tenant_id = p_tenant_id;
  INSERT INTO public.addon_subscriptions (organization_id, addon_code, monthly_price, active, canceled_at, updated_at)
    SELECT p_tenant_id, c.code, c.monthly_price, true, NULL, v_now
    FROM public.saas_addon_catalog c WHERE c.code = ANY(v_codes)
    ON CONFLICT (organization_id, addon_code) DO UPDATE SET
      monthly_price = EXCLUDED.monthly_price, active = true, canceled_at = NULL, updated_at = v_now;
  INSERT INTO public.organization_addons (tenant_id, addon_slug, status, canceled_at, updated_at)
    SELECT p_tenant_id, code, 'active', NULL, v_now FROM unnest(v_codes) AS code
    ON CONFLICT (tenant_id, addon_slug) DO UPDATE SET status = 'active', canceled_at = NULL, updated_at = v_now;

  UPDATE public.licenses SET organization_id = p_organization_id, tier = p_license_tier, status = CASE WHEN v_has_access THEN 'active' ELSE 'suspended' END, features = v_features,
    max_users = COALESCE((v_limits->>'users')::int, 1), billing_provider = p_provider,
    provider_subscription_id = p_subscription_id, provider_customer_id = p_customer_id,
    current_period_end = p_period_end, expires_at = p_period_end, ends_at = p_period_end,
    suspended_at = CASE WHEN v_has_access THEN NULL ELSE v_now END,
    canceled_at = CASE WHEN p_status = 'canceled' THEN v_now ELSE NULL END,
    metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('saas_plan_slug', p_plan_slug,
      'limits', v_limits, 'addon_codes', v_codes, 'subscription_authority', 'organization_subscriptions', 'billing_access', v_has_access),
    updated_at = v_now WHERE tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    v_email := NULLIF(trim(p_customer_email), '');
    IF v_email IS NULL THEN
      SELECT contact_email INTO v_email FROM public.organizations WHERE id = p_organization_id;
    END IF;
    IF v_email IS NULL THEN
      SELECT email INTO v_email FROM public.profiles WHERE tenant_id = p_tenant_id AND email IS NOT NULL AND role IN ('org_admin', 'admin', 'super_admin')
        ORDER BY CASE WHEN role IN ('org_admin', 'admin') THEN 0 ELSE 1 END, id LIMIT 1;
    END IF;
    IF v_email IS NULL THEN RAISE EXCEPTION 'Workspace billing email is required'; END IF;
    INSERT INTO public.licenses (tenant_id, organization_id, license_key, customer_email, tier, status, features,
      max_users, billing_provider, provider_subscription_id, provider_customer_id, current_period_end, expires_at, ends_at, metadata)
    VALUES (p_tenant_id, p_organization_id, 'saas-' || p_tenant_id::text, v_email, p_license_tier, CASE WHEN v_has_access THEN 'active' ELSE 'suspended' END, v_features,
      COALESCE((v_limits->>'users')::int, 1), p_provider, p_subscription_id, p_customer_id, p_period_end, p_period_end, p_period_end,
      jsonb_build_object('saas_plan_slug', p_plan_slug, 'limits', v_limits, 'addon_codes', v_codes,
        'subscription_authority', 'organization_subscriptions', 'billing_access', v_has_access));
  END IF;
  PERFORM public.refresh_course_builder_subscription_credits(p_tenant_id);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_platform_subscription(uuid,uuid,text,text,text,text,text,timestamptz,timestamptz,text[],text,text,text,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_platform_subscription(uuid,uuid,text,text,text,text,text,timestamptz,timestamptz,text[],text,text,text,boolean,text) TO service_role;
