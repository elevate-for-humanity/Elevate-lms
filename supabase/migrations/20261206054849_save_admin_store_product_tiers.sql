-- Give tiers created by the catalog editor a stable identity. Existing provider
-- price rows retain their identity and remain outside the editor's ownership.
ALTER TABLE public.store_prices ADD COLUMN IF NOT EXISTS admin_tier_key text;
ALTER TABLE public.store_prices ADD COLUMN IF NOT EXISTS tier_name text;
ALTER TABLE public.store_prices ADD COLUMN IF NOT EXISTS tier_features text[];
ALTER TABLE public.store_products ADD COLUMN IF NOT EXISTS features text[];
CREATE UNIQUE INDEX IF NOT EXISTS store_prices_admin_product_tier
    ON public.store_prices (product_id, admin_tier_key);

CREATE OR REPLACE FUNCTION public.save_admin_store_product(
  p_id uuid, p_name text, p_description text, p_status text, p_features text[], p_pricing jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  saved public.store_products%ROWTYPE;
  tier record;
  price_id uuid;
  prices jsonb := '[]';
BEGIN
  IF p_id IS NULL OR NULLIF(btrim(p_name), '') IS NULL OR
     p_status IS NULL OR p_status NOT IN ('draft', 'active', 'archived') THEN
    RAISE EXCEPTION 'Invalid store product';
  END IF;
  INSERT INTO public.store_products (id, name, description, status, features, updated_at)
    VALUES (p_id, p_name, p_description, p_status, COALESCE(p_features, '{}'::text[]), now())
    ON CONFLICT (id) DO UPDATE SET name = excluded.name, description = excluded.description,
      status = excluded.status, features = COALESCE(p_features, public.store_products.features),
      updated_at = excluded.updated_at
    RETURNING * INTO saved;

  IF p_pricing IS NOT NULL THEN
    FOR tier IN SELECT key, value FROM jsonb_each(p_pricing) ORDER BY key LOOP
      IF NULLIF(btrim(tier.key), '') IS NULL OR NULLIF(btrim(tier.value->>'name'), '') IS NULL OR
         jsonb_typeof(tier.value->'amount_cents') IS DISTINCT FROM 'number' OR
         (tier.value->>'amount_cents')::numeric <> trunc((tier.value->>'amount_cents')::numeric) THEN
        RAISE EXCEPTION 'Invalid store price tier';
      END IF;
      INSERT INTO public.store_prices
        (product_id, admin_tier_key, tier_name, tier_features, interval, amount_cents, currency, active)
      VALUES (saved.id, tier.key, tier.value->>'name',
        ARRAY(SELECT jsonb_array_elements_text(tier.value->'features')), 'one_time',
        (tier.value->>'amount_cents')::integer, 'usd', p_status = 'active')
      ON CONFLICT (product_id, admin_tier_key) DO UPDATE SET
        tier_name = excluded.tier_name, tier_features = excluded.tier_features,
        amount_cents = excluded.amount_cents, active = excluded.active
      RETURNING id INTO price_id;
      prices := prices || jsonb_build_array(jsonb_build_object('tier', tier.key, 'id', price_id));
    END LOOP;

    UPDATE public.store_prices SET active = false WHERE product_id = saved.id
      AND admin_tier_key IS NOT NULL AND NOT (p_pricing ? admin_tier_key);
  END IF;
  IF p_status <> 'active' THEN
    UPDATE public.store_prices SET active = false WHERE product_id = saved.id AND admin_tier_key IS NOT NULL;
  END IF;
  RETURN jsonb_build_object('product', jsonb_build_object('id', saved.id, 'name', saved.name, 'status', saved.status),
                            'prices', prices);
END
$$;
REVOKE ALL ON FUNCTION public.save_admin_store_product(uuid,text,text,text,text[],jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_admin_store_product(uuid,text,text,text,text[],jsonb) TO service_role;
