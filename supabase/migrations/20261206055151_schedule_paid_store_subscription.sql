-- Tie each Store schedule to the checkout that established its current terms.
ALTER TABLE public.billing_schedules ADD COLUMN IF NOT EXISTS store_checkout_invoice_id uuid
  REFERENCES public.billing_invoices(id);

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

  -- Both current and historical renewal invoices are downstream of an existing schedule.
  IF invoice.billing_schedule_id IS NOT NULL OR invoice.idempotency_key LIKE 'schedule:%' THEN
    renewal_id := coalesce(invoice.billing_schedule_id,split_part(invoice.idempotency_key,':',2)::uuid);
    IF schedule.id IS DISTINCT FROM renewal_id OR schedule.fulfillment_type IS DISTINCT FROM invoice.fulfillment_type THEN
      RAISE EXCEPTION 'Renewal does not match its originating schedule';
    END IF;
    RETURN schedule.id;
  END IF;

  next_date := ((invoice.paid_at AT TIME ZONE 'UTC')::date +
    CASE cadence WHEN 'annual' THEN interval '1 year' ELSE interval '1 month' END)::date;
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
  IF invoice.fulfillment_type='platform_subscription' AND schedule.status='active' THEN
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

-- Reconcile verified, delivered checkouts on an existing unbound schedule only.
-- Historical unpaid checkouts must never create collectible invoices during deployment.
DO $$
DECLARE settled record;
BEGIN
  FOR settled IN
    SELECT DISTINCT ON (s.id) i.id FROM public.billing_invoices i
    JOIN public.billing_fulfillment_jobs job ON job.billing_invoice_id=i.id AND job.status='completed'
    JOIN public.billing_schedules s ON s.provider=i.provider AND s.customer_external_key=i.customer_external_key
      AND s.fulfillment_type=i.fulfillment_type
      AND s.canonical_product_key = CASE i.fulfillment_type
        WHEN 'platform_subscription' THEN 'platform-subscription'
        WHEN 'individual_app_subscription' THEN 'individual-app-' || (i.fulfillment_payload->>'app_slug')
        WHEN 'course_builder_subscription' THEN 'individual-app-course-builder'
        WHEN 'host_shop_subscription' THEN 'host-shop-subscription' END
    WHERE i.provider='quickbooks' AND i.status='paid' AND i.paid_at IS NOT NULL
      AND i.billing_schedule_id IS NULL AND i.idempotency_key NOT LIKE 'schedule:%'
      AND s.status='active' AND s.store_checkout_invoice_id IS NULL AND s.next_invoice_date >= current_date
      AND s.provider_subscription_id IS NULL AND s.provider_approval_url IS NULL AND s.provider_status='not_configured'
    ORDER BY s.id,i.created_at DESC,i.id DESC
  LOOP
    PERFORM public.schedule_paid_store_subscription(settled.id);
  END LOOP;
END $$;
