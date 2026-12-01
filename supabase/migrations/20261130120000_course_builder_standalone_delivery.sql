-- Standalone Course Builder subscription delivery.
--
-- The store sells Course Builder on its own ($130/month). Checkout creates a
-- QuickBooks invoice whose fulfillment type is 'course_builder_subscription';
-- when that invoice is verified paid, this function delivers what was bought,
-- atomically and exactly once per invoice:
--   * a personal workspace for the buyer (tenant + billing organization +
--     owner membership in both membership tables),
--   * the workspace `course_builder` entitlement, written the same way
--     apply_platform_subscription writes add-ons (addon_subscriptions keyed by
--     tenant id plus the legacy organization_addons row),
--   * the monthly 2,500-credit course-draft allowance the offer advertises,
--     granted through grant_tenant_course_builder_credits with a per-invoice
--     idempotency key.
-- Renewal invoices for the same buyer re-assert the same workspace instead of
-- provisioning another one. The shape mirrors
-- apply_paid_individual_app_subscription (20261031195323): the paid invoice
-- row is the only input, a delivery ledger row is the exactly-once record,
-- and a changed invoice after delivery raises instead of re-delivering.

-- addon_subscriptions.addon_code references this catalog, and the entitlement
-- read path resolves the add-on's features from it, so the standalone add-on
-- must exist as an active catalog row.
INSERT INTO public.saas_addon_catalog (code, name, monthly_price, feature_codes, active)
VALUES ('course-builder', 'Course Builder', 130, ARRAY['course_builder'], true)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  monthly_price = EXCLUDED.monthly_price,
  feature_codes = EXCLUDED.feature_codes,
  active = true;

CREATE TABLE IF NOT EXISTS public.course_builder_deliveries (
  invoice_id uuid PRIMARY KEY REFERENCES public.billing_invoices(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  receipt jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.course_builder_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.course_builder_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.course_builder_deliveries TO service_role;

CREATE OR REPLACE FUNCTION public.apply_paid_course_builder_subscription(p_invoice_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  invoice public.billing_invoices;
  buyer uuid;
  selected_plan text;
  buyer_email text;
  buyer_name text;
  snapshot jsonb;
  prior jsonb;
  v_tenant_id uuid;
  v_organization_id uuid;
  v_slug text;
  v_period_end timestamptz;
BEGIN
  SELECT * INTO invoice FROM public.billing_invoices
    WHERE id = p_invoice_id AND status = 'paid' AND provider = 'quickbooks'
      AND fulfillment_type = 'course_builder_subscription' AND paid_at IS NOT NULL
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verified paid Course Builder invoice required'; END IF;
  buyer := (invoice.fulfillment_payload->>'user_id')::uuid;
  selected_plan := invoice.fulfillment_payload->>'plan_id';
  IF buyer IS NULL OR selected_plan IS NULL OR selected_plan NOT IN ('starter')
    OR COALESCE(invoice.total_cents, 0) <> 13000
    OR COALESCE((invoice.fulfillment_payload->>'amount_cents')::bigint, 0) <> 13000
  THEN RAISE EXCEPTION 'Invalid paid Course Builder invoice'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(buyer::text || ':course-builder', 0));

  snapshot := jsonb_build_object('user_id', buyer, 'plan_id', selected_plan,
    'paid_at', invoice.paid_at, 'total_cents', invoice.total_cents);
  SELECT receipt INTO prior FROM public.course_builder_deliveries WHERE invoice_id = p_invoice_id;
  IF FOUND THEN
    IF prior IS DISTINCT FROM snapshot THEN RAISE EXCEPTION 'Paid Course Builder invoice changed after delivery'; END IF;
    RETURN;
  END IF;

  -- A renewal pays for the workspace the first delivery provisioned; reuse it
  -- instead of creating a second personal workspace for the same buyer.
  SELECT tenant_id, organization_id INTO v_tenant_id, v_organization_id
    FROM public.course_builder_deliveries WHERE user_id = buyer
    ORDER BY created_at ASC LIMIT 1;

  IF v_tenant_id IS NULL THEN
    buyer_email := COALESCE(NULLIF(invoice.fulfillment_payload->>'customer_email', ''), invoice.customer_email);
    buyer_name := COALESCE(NULLIF(invoice.fulfillment_payload->>'customer_name', ''),
      NULLIF(split_part(COALESCE(buyer_email, ''), '@', 1), ''), 'Course Builder customer');
    v_slug := 'course-builder-' || buyer::text;
    INSERT INTO public.tenants (name, slug, status, active, type, settings)
      VALUES (buyer_name || ' — Course Builder', v_slug, 'active', true, 'customer',
        jsonb_build_object('source', 'course_builder_standalone', 'owner_user_id', buyer))
      RETURNING id INTO v_tenant_id;
    INSERT INTO public.organizations (slug, name, tenant_id, contact_email, type, status)
      VALUES (v_slug, buyer_name, v_tenant_id, buyer_email, 'training_provider', 'active')
      RETURNING id INTO v_organization_id;
    INSERT INTO public.tenant_members (tenant_id, user_id, tenant_role, status)
      VALUES (v_tenant_id, buyer, 'owner', 'active');
    INSERT INTO public.tenant_memberships (tenant_id, user_id, role)
      VALUES (v_tenant_id, buyer, 'owner');
  END IF;

  INSERT INTO public.addon_subscriptions (organization_id, addon_code, monthly_price, active, canceled_at, updated_at)
    VALUES (v_tenant_id, 'course-builder', 130, true, NULL, now())
    ON CONFLICT (organization_id, addon_code) DO UPDATE SET
      monthly_price = EXCLUDED.monthly_price, active = true, canceled_at = NULL, updated_at = now();
  INSERT INTO public.organization_addons (tenant_id, addon_slug, status, canceled_at, updated_at)
    VALUES (v_tenant_id, 'course-builder', 'active', NULL, now())
    ON CONFLICT (tenant_id, addon_slug) DO UPDATE SET
      status = 'active', canceled_at = NULL, updated_at = now();

  v_period_end := ((invoice.paid_at AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  PERFORM public.grant_tenant_course_builder_credits(
    v_tenant_id, 'course-creation-learning-platform', 2500,
    'subscription_monthly_allowance',
    'course-builder-standalone:' || p_invoice_id::text,
    invoice.paid_at, v_period_end,
    jsonb_build_object('billing_provider', 'quickbooks', 'source', 'course_builder_standalone'));

  INSERT INTO public.course_builder_deliveries (invoice_id, user_id, tenant_id, organization_id, receipt)
    VALUES (p_invoice_id, buyer, v_tenant_id, v_organization_id, snapshot);
END $$;
REVOKE ALL ON FUNCTION public.apply_paid_course_builder_subscription(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_paid_course_builder_subscription(uuid) TO service_role;
