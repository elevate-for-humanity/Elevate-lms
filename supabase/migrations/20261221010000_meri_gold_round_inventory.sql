-- Meri-Gold-Round inventory + profit-and-loss tracker (Curvature Body Sculpting).
-- Admin-side tracker behind the storefront stock counts on
-- elevateforhumanity.org/sites/meri-gold-round. Additive only: two new
-- tables, one view, one guarded recording function. No existing table is
-- altered. Stock counts start unset (NULL = not yet counted by the owner);
-- the storefront renders a count only when one has been entered here and
-- mirrored into lib/tenant/meri-gold-round-catalog.ts (MERI_STOCK).

CREATE TABLE IF NOT EXISTS public.meri_inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE,
  upc text,
  name text NOT NULL,
  sale_price_cents integer,
  unit_cost_cents integer,
  stock_on_hand integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.meri_inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.meri_inventory_items(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('in', 'out', 'adjust')),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_cost_cents integer,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS meri_inventory_movements_item_created_idx
  ON public.meri_inventory_movements (item_id, created_at DESC);

INSERT INTO public.meri_inventory_items (sku, upc, name, sale_price_cents) VALUES
  ('/products/sip-and-shrink-tea-set', '884400019486', 'Sip & Shrink Tea — Box & Bag Set', 2499),
  ('/products/mint-glow-tea-set', '884400378729', 'Mint Glow Tea — Box & Bag Set', 2499),
  ('/products/citrus-detox-tea-set', '884400384010', 'Citrus Detox Tea — Box & Bag Set', 2499),
  ('/products/vitality-cleanse-tea-set', '884400797179', 'Vitality Cleanse Tea — Box & Bag Set', 2499),
  ('/products/meri-gold-round-signature-36-oil-wellness-blend', '884400286574', 'Meri-Gold-Round Signature Body Oil Roll-On — 50 mL', 4500),
  ('/products/signature-body-oil-roll-on-10ml', '197644094028', 'Meri-Gold-Round Signature Body Oil Roll-On — 10 mL', NULL),
  ('/products/whipped-shea-butter-with-essential-oils', '884400793508', 'Meri-Gold-Round Shea Body Butter', 3500),
  ('/products/meri-gold-round-turmeric-glycerin-soap', '198715662511', 'Meri-Gold-Round Turmeric Glycerin Soap', 1299),
  ('/products/glucomannan-companion', NULL, 'Glucomannan Companion', NULL)
ON CONFLICT (sku) DO NOTHING;

CREATE OR REPLACE VIEW public.meri_inventory_pnl AS
SELECT
  i.id AS item_id,
  i.sku,
  i.upc,
  i.name,
  i.sale_price_cents,
  i.unit_cost_cents,
  i.stock_on_hand,
  COALESCE(SUM(m.quantity) FILTER (WHERE m.kind = 'in'), 0) AS units_in,
  COALESCE(SUM(m.quantity) FILTER (WHERE m.kind = 'out'), 0) AS units_out,
  COALESCE(SUM(m.quantity * i.sale_price_cents) FILTER (WHERE m.kind = 'out'), 0) AS revenue_cents,
  COALESCE(SUM(m.quantity * COALESCE(m.unit_cost_cents, i.unit_cost_cents, 0)) FILTER (WHERE m.kind = 'out'), 0) AS cogs_cents,
  COALESCE(SUM(m.quantity * i.sale_price_cents) FILTER (WHERE m.kind = 'out'), 0)
    - COALESCE(SUM(m.quantity * COALESCE(m.unit_cost_cents, i.unit_cost_cents, 0)) FILTER (WHERE m.kind = 'out'), 0) AS gross_profit_cents,
  COALESCE(SUM(m.quantity * COALESCE(m.unit_cost_cents, 0)) FILTER (WHERE m.kind = 'in'), 0) AS inventory_spend_cents
FROM public.meri_inventory_items i
LEFT JOIN public.meri_inventory_movements m ON m.item_id = i.id
GROUP BY i.id, i.sku, i.upc, i.name, i.sale_price_cents, i.unit_cost_cents, i.stock_on_hand;

CREATE OR REPLACE FUNCTION public.record_meri_inventory_movement(
  p_item_id uuid,
  p_kind text,
  p_quantity integer,
  p_unit_cost_cents integer DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS public.meri_inventory_movements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_role text;
  v_movement public.meri_inventory_movements%rowtype;
BEGIN
  IF auth.role() <> 'service_role' THEN
    IF v_actor IS NULL THEN
      RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
    END IF;
    SELECT lower(coalesce(role::text, '')) INTO v_role
    FROM public.profiles
    WHERE id = v_actor;
    IF v_role NOT IN ('admin', 'super_admin') THEN
      RAISE EXCEPTION 'Admin role required' USING errcode = '42501';
    END IF;
  END IF;

  IF p_kind NOT IN ('in', 'out', 'adjust') THEN
    RAISE EXCEPTION 'Invalid movement kind' USING errcode = '22023';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Quantity must be positive' USING errcode = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.meri_inventory_items WHERE id = p_item_id) THEN
    RAISE EXCEPTION 'Unknown inventory item' USING errcode = '22023';
  END IF;

  INSERT INTO public.meri_inventory_movements (item_id, kind, quantity, unit_cost_cents, note, created_by)
  VALUES (p_item_id, p_kind, p_quantity, p_unit_cost_cents, p_note, v_actor)
  RETURNING * INTO v_movement;

  UPDATE public.meri_inventory_items
  SET stock_on_hand = CASE
        WHEN p_kind = 'in' THEN COALESCE(stock_on_hand, 0) + p_quantity
        WHEN p_kind = 'out' THEN COALESCE(stock_on_hand, 0) - p_quantity
        ELSE p_quantity
      END,
      unit_cost_cents = CASE
        WHEN p_kind = 'in' AND p_unit_cost_cents IS NOT NULL THEN p_unit_cost_cents
        ELSE unit_cost_cents
      END,
      updated_at = now()
  WHERE id = p_item_id;

  RETURN v_movement;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_meri_inventory_movement(uuid, text, integer, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_meri_inventory_movement(uuid, text, integer, integer, text) TO authenticated, service_role;

ALTER TABLE public.meri_inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meri_inventory_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meri_inventory_items_admin_read ON public.meri_inventory_items;
CREATE POLICY meri_inventory_items_admin_read ON public.meri_inventory_items
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND lower(coalesce(p.role::text, '')) IN ('admin', 'super_admin')));

DROP POLICY IF EXISTS meri_inventory_movements_admin_read ON public.meri_inventory_movements;
CREATE POLICY meri_inventory_movements_admin_read ON public.meri_inventory_movements
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND lower(coalesce(p.role::text, '')) IN ('admin', 'super_admin')));
