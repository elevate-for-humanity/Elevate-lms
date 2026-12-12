-- Store guest checkout + PayPal + refunds (2026-12-12, Elizabeth: create what
-- is needed so checkout does not fail).
--
-- Additive only: guest identity + confirmation token + provider payment id +
-- failure/receipt stamps on store_orders; the existing student-oriented
-- refunds table gains store-order columns (student_record_id becomes
-- nullable so a store refund row needs no student record). The paid-order
-- RPC is replaced with a guest-aware version: account orders behave exactly
-- as before; a guest order (user_id null) settles only when the invoice
-- payload guest_email matches the order, and grants no entitlements (the
-- receipt/confirmation link is the guest purchase record).

ALTER TABLE public.store_orders
  ADD COLUMN IF NOT EXISTS guest_name text,
  ADD COLUMN IF NOT EXISTS guest_email text,
  ADD COLUMN IF NOT EXISTS confirmation_token text,
  ADD COLUMN IF NOT EXISTS provider_payment_id text,
  ADD COLUMN IF NOT EXISTS payment_failure_reason text,
  ADD COLUMN IF NOT EXISTS receipt_sent_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS store_orders_confirmation_token_unique
  ON public.store_orders (confirmation_token)
  WHERE confirmation_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS store_orders_guest_email_idx
  ON public.store_orders (lower(guest_email))
  WHERE guest_email IS NOT NULL;

DO $$
DECLARE existing_rule text;
BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO existing_rule FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.store_orders'::regclass AND conname = 'store_orders_status_check' AND contype = 'c';
  IF existing_rule IS NOT NULL AND existing_rule NOT LIKE '%partially_refunded%' THEN
    ALTER TABLE public.store_orders DROP CONSTRAINT store_orders_status_check;
    EXECUTE format('ALTER TABLE public.store_orders ADD CONSTRAINT store_orders_status_check CHECK ((%s) OR status = %L)', existing_rule,'partially_refunded');
  END IF;
END;
$$;

ALTER TABLE public.refunds
  ALTER COLUMN student_record_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS store_order_id uuid REFERENCES public.store_orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS amount_cents bigint,
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS provider_refund_id text,
  ADD COLUMN IF NOT EXISTS requested_by_email text;

CREATE INDEX IF NOT EXISTS refunds_store_order_idx
  ON public.refunds (store_order_id)
  WHERE store_order_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.complete_paid_store_order(
  p_billing_invoice_id uuid,
  p_order_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  paid_invoice public.billing_invoices%ROWTYPE;
  target_order public.store_orders%ROWTYPE;
  item record;
  snapshot_total bigint := 0;
  physical boolean;
  shipping jsonb;
  review_address boolean := false;
  review_stock boolean := false;
  remaining_stock integer;
BEGIN
  SELECT * INTO paid_invoice FROM public.billing_invoices WHERE id = p_billing_invoice_id FOR SHARE;
  IF NOT FOUND OR paid_invoice.provider IS DISTINCT FROM 'quickbooks'
     OR upper(paid_invoice.currency) IS DISTINCT FROM 'USD'
     OR paid_invoice.status IS DISTINCT FROM 'paid' OR paid_invoice.paid_at IS NULL
     OR nullif(paid_invoice.provider_invoice_id, '') IS NULL
     OR paid_invoice.fulfillment_type IS DISTINCT FROM 'store_order'
     OR paid_invoice.fulfillment_payload->>'store_order_id' IS DISTINCT FROM p_order_id::text THEN
    RAISE EXCEPTION 'Confirmed store payment is required';
  END IF;

  SELECT * INTO target_order FROM public.store_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR target_order.total_cents IS NULL OR target_order.total_cents <= 0
     OR (target_order.user_id IS NOT NULL
         AND paid_invoice.fulfillment_payload->>'user_id' IS DISTINCT FROM target_order.user_id::text)
     OR (target_order.user_id IS NULL
         AND (nullif(target_order.guest_email, '') IS NULL
              OR lower(paid_invoice.fulfillment_payload->>'guest_email') IS DISTINCT FROM lower(target_order.guest_email)))
     OR paid_invoice.total_cents IS DISTINCT FROM target_order.total_cents::bigint
     OR paid_invoice.fulfillment_payload->>'amount_cents' IS DISTINCT FROM target_order.total_cents::text
     OR (target_order.billing_provider IS NOT NULL AND target_order.billing_provider <> 'quickbooks')
     OR (target_order.provider_invoice_id IS NOT NULL AND target_order.provider_invoice_id <> paid_invoice.provider_invoice_id) THEN
    RAISE EXCEPTION 'Payment does not match this store order';
  END IF;

  IF target_order.status IN ('paid','shipped','delivered') AND target_order.provider_invoice_id = paid_invoice.provider_invoice_id THEN
    RETURN p_order_id;
  END IF;
  -- A provider callback can confirm payment after checkout timed out writing its response.
  IF target_order.status IS NULL OR target_order.status NOT IN ('pending', 'failed', 'paid_review') THEN
    RAISE EXCEPTION 'Store order cannot be settled';
  END IF;
  IF jsonb_typeof(target_order.items) IS DISTINCT FROM 'array' OR jsonb_array_length(target_order.items) NOT BETWEEN 1 AND 25 THEN
    RAISE EXCEPTION 'Invalid store order snapshot';
  END IF;
  -- A held order already records the verified invoice address. Staff may
  -- correct or clear it before retrying; the immutable invoice is the source
  -- only for the initial settlement.
  shipping := coalesce(nullif(CASE WHEN target_order.status = 'paid_review'
    THEN target_order.shipping_address ELSE paid_invoice.fulfillment_payload->'shipping_address' END,
    'null'::jsonb), '{}'::jsonb);

  -- A legacy checkout omitted cart revision keys and allowed physical products
  -- with missing shipping flags or unknown inventory. Verify the entire mixed
  -- order but roll back any partial delivery when staff must resolve it.
  BEGIN
  -- Consistent product lock order also covers distinct paid orders sharing stock.
  FOR item IN
    SELECT line.*, NOT (snapshot.value ? 'cart_item_id' OR snapshot.value ? 'cart_item_updated_at') AS legacy
    FROM jsonb_array_elements(target_order.items) AS snapshot(value)
    CROSS JOIN LATERAL jsonb_to_record(snapshot.value) AS line (
      product_id uuid, slug text, quantity integer, unit_price_cents integer, name text, type text,
      requires_shipping boolean, track_inventory boolean, cart_item_id uuid, cart_item_updated_at timestamptz
    ) ORDER BY product_id
  LOOP
    IF item.product_id IS NULL OR item.quantity IS NULL OR item.quantity NOT BETWEEN 1 AND 10
       OR nullif(item.name, '') IS NULL OR item.unit_price_cents IS NULL OR item.unit_price_cents <= 0 THEN
      RAISE EXCEPTION 'Invalid store order line';
    END IF;
    snapshot_total := snapshot_total + item.quantity::bigint * item.unit_price_cents;
    physical := coalesce(item.requires_shipping, false) OR coalesce(item.type = 'physical',false);
    IF physical AND (nullif(trim(shipping->>'address'), '') IS NULL OR nullif(trim(shipping->>'city'), '') IS NULL
       OR nullif(trim(shipping->>'state'), '') IS NULL OR nullif(trim(shipping->>'zip_code'), '') IS NULL) THEN
      IF item.legacy AND item.requires_shipping IS FALSE AND item.type = 'physical' THEN
        review_address := true;
      ELSE
        RAISE EXCEPTION 'Shipping address is required for physical store purchases';
      END IF;
    END IF;

    IF item.track_inventory THEN
      SELECT inventory_quantity INTO remaining_stock FROM public.products WHERE id = item.product_id FOR UPDATE;
      IF NOT FOUND OR remaining_stock IS NULL OR remaining_stock < item.quantity THEN
        review_stock := true;
      ELSE
        UPDATE public.products SET inventory_quantity = inventory_quantity - item.quantity WHERE id = item.product_id;
      END IF;
    END IF;

    IF NOT physical AND target_order.user_id IS NOT NULL THEN
      INSERT INTO public.user_entitlements AS existing (
        user_id,product_id,name,description,status,entitlement_type,granted_at,billing_provider,provider_payment_id,updated_at
      ) VALUES (
        target_order.user_id,item.product_id,item.name,'Store purchase: ' || item.name,'active',
        coalesce(nullif(item.type,''),'store_product'),now(),'quickbooks',p_billing_invoice_id::text,now()
      ) ON CONFLICT (user_id, product_id) WHERE product_id IS NOT NULL DO UPDATE
      SET name = excluded.name, description = excluded.description, status = excluded.status,
          entitlement_type = excluded.entitlement_type, granted_at = excluded.granted_at,
          billing_provider = excluded.billing_provider, provider_payment_id = excluded.provider_payment_id, updated_at = now()
      WHERE existing.revoked_at IS NULL AND existing.status IS DISTINCT FROM 'revoked';
      IF NOT FOUND THEN RAISE EXCEPTION 'Revoked store access requires staff review'; END IF;
    END IF;

    -- The published HVAC course and its workbook belong to the same paid order.
    -- Run enrollment in this transaction so a later stock/receipt failure grants nothing.
    IF item.product_id = 'b42450f3-c557-5d6e-98c9-921fba2afbec'::uuid AND target_order.user_id IS NOT NULL THEN
      IF item.slug IS DISTINCT FROM 'hvac-epa608-guided-practice-workbook' OR item.quantity <> 1
         OR item.unit_price_cents <> 18200 OR physical THEN RAISE EXCEPTION 'Invalid HVAC bundle snapshot'; END IF;
      INSERT INTO public.course_enrollments (student_id,course_id,status)
        VALUES(target_order.user_id,'d48c61c4-8880-4d9d-9ab5-fab4dd51b201'::uuid,'active')
        ON CONFLICT (student_id,course_id) DO NOTHING;
      PERFORM 1 FROM public.course_enrollments WHERE student_id = target_order.user_id
        AND course_id = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201'::uuid AND revoked_at IS NULL
        AND status IN ('active','enrolled','in_progress','confirmed','completed') FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Existing HVAC enrollment requires staff review'; END IF;
    END IF;

    -- A browser-only order, or an item edited after checkout, has no matching saved-cart revision.
    IF item.cart_item_id IS NOT NULL AND target_order.user_id IS NOT NULL THEN
      DELETE FROM public.cart_items WHERE id = item.cart_item_id AND user_id = target_order.user_id
        AND product_id = item.product_id AND quantity = item.quantity
        AND updated_at IS NOT DISTINCT FROM item.cart_item_updated_at;
    END IF;
  END LOOP;

  IF snapshot_total <> target_order.total_cents THEN RAISE EXCEPTION 'Store order lines do not match the paid amount'; END IF;
  IF review_address OR review_stock THEN RAISE SQLSTATE 'P0S01'; END IF;
  EXCEPTION WHEN SQLSTATE 'P0S01' THEN
    UPDATE public.store_orders SET status = 'paid_review', billing_provider = 'quickbooks',
      provider_invoice_id = paid_invoice.provider_invoice_id, shipping_address = shipping,
      notes = concat_ws(' ', 'Payment received. Fulfillment on hold.',
        CASE WHEN review_address THEN 'Confirm and save the delivery address.' END,
        CASE WHEN review_stock THEN 'Reconcile tracked stock for the ordered products.' END), updated_at = now()
      WHERE id = p_order_id;
    RETURN NULL;
  END;

  UPDATE public.store_orders SET status = 'paid', billing_provider = 'quickbooks',
      provider_invoice_id = paid_invoice.provider_invoice_id, shipping_address = shipping,
      notes = 'QuickBooks payment confirmed ' || paid_invoice.paid_at, updated_at = now()
    WHERE id = p_order_id;
  RETURN p_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_paid_store_order(uuid,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_paid_store_order(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_paid_store_order(uuid,uuid) TO service_role;
