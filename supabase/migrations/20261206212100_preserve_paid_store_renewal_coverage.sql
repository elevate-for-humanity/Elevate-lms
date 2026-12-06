CREATE OR REPLACE FUNCTION public.schedule_paid_store_subscription(p_invoice_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  invoice public.billing_invoices%ROWTYPE;
  schedule public.billing_schedules%ROWTYPE;
  terms jsonb;
  product_key text;
  buyer_key text;
  cadence text := 'monthly';
  next_date date;
  coverage_until timestamptz;
  renewal_id uuid;
BEGIN
  SELECT * INTO invoice FROM public.billing_invoices WHERE id=p_invoice_id FOR SHARE;
  IF NOT FOUND OR invoice.provider IS DISTINCT FROM 'quickbooks' OR invoice.status IS DISTINCT FROM 'paid'
     OR invoice.paid_at IS NULL OR nullif(invoice.provider_invoice_id,'') IS NULL
     OR invoice.total_cents IS NULL OR invoice.total_cents <= 0 THEN
    RAISE EXCEPTION 'A verified paid QuickBooks subscription invoice is required';
  END IF;
  terms := invoice.fulfillment_payload;
  CASE invoice.fulfillment_type
    WHEN 'platform_subscription' THEN
      product_key := 'platform-subscription'; buyer_key := 'organization:' || nullif(terms->>'organization_id','');
      cadence := terms->>'billing_interval';
    WHEN 'individual_app_subscription' THEN
      product_key := 'individual-app-' || nullif(terms->>'app_slug',''); buyer_key := 'user:' || nullif(terms->>'user_id','');
    WHEN 'course_builder_subscription' THEN
      product_key := 'individual-app-course-builder'; buyer_key := 'user:' || nullif(terms->>'user_id','');
    WHEN 'host_shop_subscription' THEN
      product_key := 'host-shop-subscription'; buyer_key := 'partner:' || nullif(terms->>'partner_id','');
    ELSE RAISE EXCEPTION 'Unsupported Store subscription invoice';
  END CASE;
  IF product_key IS NULL OR buyer_key IS NULL OR cadence IS NULL OR cadence NOT IN ('monthly','annual')
     OR invoice.customer_external_key IS DISTINCT FROM buyer_key
     OR terms->>'amount_cents' IS DISTINCT FROM invoice.total_cents::text THEN
    RAISE EXCEPTION 'Subscription invoice terms are inconsistent';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(buyer_key || ':' || product_key,0));
  SELECT * INTO schedule FROM public.billing_schedules
    WHERE provider='quickbooks' AND customer_external_key=buyer_key AND canonical_product_key=product_key FOR UPDATE;

  next_date := ((invoice.paid_at AT TIME ZONE 'UTC')::date +
    CASE cadence WHEN 'annual' THEN interval '1 year' ELSE interval '1 month' END)::date;

  -- Both current and historical renewal invoices are downstream of an existing schedule.
  IF invoice.billing_schedule_id IS NOT NULL OR invoice.idempotency_key LIKE 'schedule:%' THEN
    renewal_id := coalesce(invoice.billing_schedule_id,split_part(invoice.idempotency_key,':',2)::uuid);
    IF schedule.id IS DISTINCT FROM renewal_id OR schedule.fulfillment_type IS DISTINCT FROM invoice.fulfillment_type THEN
      RAISE EXCEPTION 'Renewal does not match its originating schedule';
    END IF;
    -- An already-issued renewal can be paid after a cadence change. Only a
    -- receipt for the active schedule's exact feature set can defer its bill.
    IF schedule.status='active' AND invoice.fulfillment_type='platform_subscription'
       AND schedule.fulfillment_payload->>'organization_id' = terms->>'organization_id'
       AND schedule.fulfillment_payload->>'tenant_id' = terms->>'tenant_id'
       AND schedule.fulfillment_payload->>'plan_id' = nullif(terms->>'plan_id','')
       AND jsonb_typeof(coalesce(terms->'addon_codes','[]'::jsonb))='array'
       AND jsonb_typeof(coalesce(schedule.fulfillment_payload->'addon_codes','[]'::jsonb))='array'
       AND coalesce(schedule.fulfillment_payload->'addon_codes','[]'::jsonb) @> coalesce(terms->'addon_codes','[]'::jsonb)
       AND coalesce(schedule.fulfillment_payload->'addon_codes','[]'::jsonb) <@ coalesce(terms->'addon_codes','[]'::jsonb)
       AND schedule.collection_mode='manual_invoice' AND schedule.collection_provider='none'
       AND schedule.provider_subscription_id IS NULL AND schedule.provider_approval_url IS NULL
       AND schedule.provider_status='not_configured' THEN
      UPDATE public.billing_schedules SET next_invoice_date=next_date,updated_at=now()
        WHERE id=schedule.id AND next_invoice_date < next_date;
    END IF;
    RETURN schedule.id;
  END IF;

  IF schedule.id IS NULL THEN
    INSERT INTO public.billing_schedules (
      customer_external_key,customer_name,customer_email,canonical_product_key,product_name,product_description,
      provider,amount_cents,cadence,next_invoice_date,status,collection_mode,collection_provider,
      fulfillment_type,fulfillment_payload,store_checkout_invoice_id
    ) VALUES (
      buyer_key,coalesce(nullif(terms->>'customer_name',''),invoice.customer_email),invoice.customer_email,
      product_key,coalesce(nullif(terms->>'renewal_name',''),product_key),terms->>'renewal_description',
      'quickbooks',invoice.total_cents,cadence,next_date,'active','manual_invoice','none',
      invoice.fulfillment_type,terms,invoice.id
    ) RETURNING id INTO schedule.id;
    RETURN schedule.id;
  END IF;
  IF schedule.fulfillment_type IS DISTINCT FROM invoice.fulfillment_type THEN
    RAISE EXCEPTION 'Conflicting subscription schedule requires review';
  END IF;
  -- Replaying the original checkout or a renewal must preserve later operator and buyer decisions.
  IF schedule.store_checkout_invoice_id=invoice.id OR schedule.status NOT IN ('active','canceled') THEN RETURN schedule.id; END IF;
  -- Only an independently initiated checkout after cancellation can restart billing.
  IF schedule.status='canceled' AND (schedule.updated_at IS NULL OR invoice.created_at <= schedule.updated_at) THEN
    RETURN schedule.id;
  END IF;
  IF schedule.store_checkout_invoice_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.billing_invoices previous WHERE previous.id=schedule.store_checkout_invoice_id
      AND (previous.created_at,previous.id) >= (invoice.created_at,invoice.id)
  ) THEN RETURN schedule.id; END IF;
  IF schedule.provider_subscription_id IS NOT NULL OR schedule.provider_approval_url IS NOT NULL
     OR schedule.provider_status IS DISTINCT FROM 'not_configured' THEN
    RAISE EXCEPTION 'An existing provider collection agreement requires review';
  END IF;
  -- Issuing a renewal advances its invoice date before payment. Read the
  -- paid receipts for this buyer's exact platform entitlement instead.
  -- The independently initiated checkout has already passed the cancellation
  -- and replay checks. Previously paid coverage survives a billing restart.
  IF invoice.fulfillment_type='platform_subscription' THEN
    SELECT max(((prior.paid_at AT TIME ZONE 'UTC') +
      CASE prior.fulfillment_payload->>'billing_interval'
        WHEN 'annual' THEN interval '1 year' WHEN 'monthly' THEN interval '1 month' END) AT TIME ZONE 'UTC')
      INTO coverage_until
      FROM public.billing_invoices prior
      WHERE prior.provider='quickbooks' AND prior.status='paid' AND prior.paid_at <= invoice.paid_at
        AND prior.id <> invoice.id AND nullif(prior.provider_invoice_id,'') IS NOT NULL
        AND prior.total_cents > 0 AND prior.fulfillment_payload->>'amount_cents' = prior.total_cents::text
        AND prior.customer_external_key=buyer_key AND prior.fulfillment_type='platform_subscription'
        AND prior.fulfillment_payload->>'organization_id' = terms->>'organization_id'
        AND prior.fulfillment_payload->>'tenant_id' = terms->>'tenant_id'
        AND prior.fulfillment_payload->>'plan_id' = nullif(terms->>'plan_id','')
        AND jsonb_typeof(coalesce(terms->'addon_codes','[]'::jsonb))='array'
        AND coalesce(prior.fulfillment_payload->'addon_codes','[]'::jsonb) @> coalesce(terms->'addon_codes','[]'::jsonb)
        AND coalesce(prior.fulfillment_payload->'addon_codes','[]'::jsonb) <@ coalesce(terms->'addon_codes','[]'::jsonb)
        AND (prior.id=schedule.store_checkout_invoice_id OR prior.billing_schedule_id=schedule.id
          OR (split_part(prior.idempotency_key,':',1)='schedule' AND split_part(prior.idempotency_key,':',2)=schedule.id::text)
          OR EXISTS (SELECT 1 FROM public.billing_fulfillment_jobs job
            WHERE job.billing_invoice_id=prior.id AND job.status='completed'));
    next_date := greatest(next_date,(coverage_until AT TIME ZONE 'UTC')::date);
  END IF;
  UPDATE public.billing_schedules SET
    customer_name=coalesce(nullif(terms->>'customer_name',''),schedule.customer_name),
    customer_email=invoice.customer_email, product_name=coalesce(nullif(terms->>'renewal_name',''),schedule.product_name),
    product_description=coalesce(terms->>'renewal_description',schedule.product_description),
    amount_cents=invoice.total_cents,cadence=CASE WHEN invoice.fulfillment_type='platform_subscription'
      THEN terms->>'billing_interval' ELSE 'monthly' END,
    -- Preserve the existing invoice date when binding a legacy schedule or a
    -- non-platform product. An established platform plan switch uses paid coverage.
    next_invoice_date=CASE WHEN schedule.status='active' AND
      (schedule.store_checkout_invoice_id IS NULL OR invoice.fulfillment_type <> 'platform_subscription')
      THEN greatest(schedule.next_invoice_date,next_date) ELSE next_date END,status='active',
    collection_mode='manual_invoice',collection_provider='none',fulfillment_payload=terms,
    store_checkout_invoice_id=invoice.id,updated_at=now()
    WHERE id=schedule.id;

  -- Fulfillment already installed the newly paid term. Extend it only when
  -- this same set of features has an independently verified later expiration.
  IF coverage_until IS NOT NULL THEN
    UPDATE public.organization_subscriptions SET
      current_period_end=CASE WHEN current_period_end < coverage_until THEN coverage_until ELSE current_period_end END
      WHERE organization_id::text=terms->>'organization_id' AND billing_provider='quickbooks'
        AND provider_subscription_id='schedule:' || (terms->>'organization_id') || ':platform-subscription'
        AND status='active' AND current_period_end < coverage_until;
    UPDATE public.licenses SET
      current_period_end=CASE WHEN current_period_end < coverage_until THEN coverage_until ELSE current_period_end END,
      expires_at=CASE WHEN expires_at < coverage_until THEN coverage_until ELSE expires_at END,
      ends_at=CASE WHEN ends_at < coverage_until THEN coverage_until ELSE ends_at END
      WHERE organization_id::text=terms->>'organization_id' AND tenant_id::text=terms->>'tenant_id'
        AND billing_provider='quickbooks' AND status='active'
        AND provider_subscription_id='schedule:' || (terms->>'organization_id') || ':platform-subscription'
        AND (current_period_end < coverage_until
          OR expires_at < coverage_until OR ends_at < coverage_until);
  END IF;
  RETURN schedule.id;
END $$;
REVOKE ALL ON FUNCTION public.schedule_paid_store_subscription(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_paid_store_subscription(uuid) TO service_role;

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
  IF p_provider NOT IN ('quickbooks', 'stripe') OR p_provider IS NULL THEN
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
