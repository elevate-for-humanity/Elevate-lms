-- products, user_entitlements, store_orders: record the PRODUCTION
-- definitions of the three store tables.
--
-- Why this file exists (student-view audit, Dec 28, 2026): each of the
-- three tables has exactly one founding-form CREATE in the repo, and
-- each has drifted from it. products was captured at 35 columns in
-- 20260227000004_schema_governance_baseline_batch2.sql; production has
-- 46, and resolves the repo's open conflicts (features is text[], not
-- jsonb; there is no catalog_group CHECK and no updated_at column).
-- user_entitlements was captured in
-- 20260601000005_baseline_untracked_tables.sql with no primary key
-- declared; production has one, plus a status default the capture did
-- not record. store_orders was created in
-- 20260430000007_fix_failed_migrations.sql with a six-value status
-- CHECK that later migrations extended by reading the live rule and
-- OR-ing new values in, so its current text existed nowhere in the
-- repo; production's CHECK carries eleven values -- and not two of the
-- values the December 2026 extensions attested. This file records all
-- three tables exactly as production carries them today.
--
-- Source: live production schema read on 2026-12-28
-- (information_schema.columns, pg_constraint / pg_get_constraintdef,
-- pg_indexes, pg_policies, pg_class, pg_trigger). Integrity fingerprints
-- of the extraction, each run twice with identical results: columns
-- md5 beea011e415f2fdd2956e2dc81d2bb9a; constraints md5
-- b023ced59a3f028f0bb677f59d87cd65.
--
-- Safety: every statement is guarded -- CREATE TABLE IF NOT EXISTS,
-- constraint adds checked against pg_constraint, CREATE INDEX IF NOT
-- EXISTS, DROP POLICY / DROP TRIGGER IF EXISTS before each CREATE.
-- There are no destructive statements and no data movement. Against
-- production as it stands, each statement either skips or restates the
-- identical production definition, so applying this file changes
-- nothing there; on a fresh database it is the definition production
-- actually runs.
--
-- Notes on the recorded shapes:
-- * Unique indexes that back a primary key or unique constraint
--   (products_pkey, products_slug_key, user_entitlements_pkey,
--   store_orders_pkey) are created by their constraints and are not
--   repeated as CREATE INDEX statements.
-- * store_orders carries two indexes on confirmation_token in
--   production -- one plain, one unique, both partial. Both are
--   recorded, exactly as found.
-- * The trigger function on products (auto_populate_tenant_id) is
--   recorded in its own migrations and is out of scope here; only the
--   trigger definition is recorded, with the unqualified function name
--   production carries.

-- =====================================================================
-- public.products (46 columns, 6 constraints, 8 indexes, 12 policies,
-- 1 trigger; RLS enabled, not forced)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name character varying NOT NULL,
  slug character varying NOT NULL,
  description text,
  price numeric NOT NULL DEFAULT 0,
  type character varying DEFAULT 'digital'::character varying,
  category character varying,
  image_url text,
  stripe_price_id character varying,
  is_active boolean DEFAULT true,
  created_at timestamptz DEFAULT now(),
  audiences text[] DEFAULT '{}'::text[],
  features text[] DEFAULT '{}'::text[],
  tags text[] DEFAULT '{}'::text[],
  is_featured boolean DEFAULT false,
  badge text,
  sort_order integer DEFAULT 0,
  inventory_quantity integer DEFAULT 0,
  track_inventory boolean DEFAULT false,
  requires_shipping boolean DEFAULT false,
  stripe_product_id text,
  billing_type text DEFAULT 'one_time'::text,
  recurring_interval text,
  trial_days integer DEFAULT 0,
  license_type text,
  seat_limit integer,
  requires_approval boolean DEFAULT false,
  compare_price numeric,
  setup_fee numeric DEFAULT 0,
  currency text DEFAULT 'usd'::text,
  short_description text,
  icon text,
  demo_url text,
  documentation_url text,
  tenant_id uuid,
  stripe_deposit_price_id text,
  price_cents integer,
  long_description text,
  ideal_for text,
  apps_included jsonb DEFAULT '[]'::jsonb,
  setup_fee_cents integer DEFAULT 0,
  catalog_group text DEFAULT 'store'::text,
  provider_price_id character varying,
  provider_product_id text,
  provider_deposit_price_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.products'::regclass AND conname = 'products_slug_key') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_slug_key UNIQUE (slug);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.products'::regclass AND conname = 'products_tenant_id_fkey') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.products'::regclass AND conname = 'products_billing_type_check') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_billing_type_check CHECK ((billing_type = ANY (ARRAY['one_time'::text, 'subscription'::text, 'usage'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.products'::regclass AND conname = 'products_license_type_check') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_license_type_check CHECK ((license_type = ANY (ARRAY['managed'::text, 'source_use'::text, 'enterprise'::text, NULL::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.products'::regclass AND conname = 'products_recurring_interval_check') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_recurring_interval_check CHECK ((recurring_interval = ANY (ARRAY['month'::text, 'year'::text, NULL::text])));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_products_billing_type ON public.products USING btree (billing_type);
CREATE INDEX IF NOT EXISTS idx_products_catalog ON public.products USING btree (catalog_group, is_active, sort_order);
CREATE INDEX IF NOT EXISTS idx_products_category ON public.products USING btree (category) WHERE (category IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_products_slug ON public.products USING btree (slug);
CREATE INDEX IF NOT EXISTS idx_products_stripe_product_id ON public.products USING btree (stripe_product_id) WHERE (stripe_product_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_products_tenant_id ON public.products USING btree (tenant_id) WHERE (tenant_id IS NOT NULL);

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public products" ON public.products;
CREATE POLICY "Public products" ON public.products
  FOR SELECT TO public
  USING (true);

DROP POLICY IF EXISTS "Public read active products" ON public.products;
CREATE POLICY "Public read active products" ON public.products
  FOR SELECT TO public
  USING ((is_active = true));

DROP POLICY IF EXISTS "Service role full access" ON public.products;
CREATE POLICY "Service role full access" ON public.products
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS admin_bypass_delete ON public.products;
CREATE POLICY admin_bypass_delete ON public.products
  FOR DELETE TO authenticated
  USING (rpc_private.is_admin());

DROP POLICY IF EXISTS admin_bypass_insert ON public.products;
CREATE POLICY admin_bypass_insert ON public.products
  FOR INSERT TO authenticated
  WITH CHECK (rpc_private.is_admin());

DROP POLICY IF EXISTS admin_bypass_select ON public.products;
CREATE POLICY admin_bypass_select ON public.products
  FOR SELECT TO authenticated
  USING (rpc_private.is_admin());

DROP POLICY IF EXISTS admin_bypass_update ON public.products;
CREATE POLICY admin_bypass_update ON public.products
  FOR UPDATE TO authenticated
  USING (rpc_private.is_admin())
  WITH CHECK (rpc_private.is_admin());

DROP POLICY IF EXISTS auth_read_products ON public.products;
CREATE POLICY auth_read_products ON public.products
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS products_tenant_delete ON public.products;
CREATE POLICY products_tenant_delete ON public.products
  FOR DELETE TO public
  USING (rpc_private.is_super_admin());

DROP POLICY IF EXISTS products_tenant_insert ON public.products;
CREATE POLICY products_tenant_insert ON public.products
  FOR INSERT TO public
  WITH CHECK ((rpc_private.is_super_admin() OR (tenant_id = rpc_private.get_current_tenant_id())));

DROP POLICY IF EXISTS products_tenant_update ON public.products;
CREATE POLICY products_tenant_update ON public.products
  FOR UPDATE TO public
  USING ((rpc_private.is_super_admin() OR (tenant_id = rpc_private.get_current_tenant_id())));

DROP POLICY IF EXISTS require_privileged_aal2 ON public.products;
CREATE POLICY require_privileged_aal2 ON public.products
  FOR ALL TO authenticated
  USING (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied))
  WITH CHECK (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

DROP TRIGGER IF EXISTS trg_auto_tenant_products ON public.products;
CREATE TRIGGER trg_auto_tenant_products BEFORE INSERT ON public.products FOR EACH ROW EXECUTE FUNCTION auto_populate_tenant_id();

-- =====================================================================
-- public.user_entitlements (15 columns, 2 constraints, 2 indexes,
-- 6 policies, no triggers; RLS enabled, not forced)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.user_entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  name text,
  description text,
  status text DEFAULT 'active'::text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  product_id uuid,
  entitlement_type text,
  granted_at timestamptz,
  stripe_payment_id text,
  revoke_reason text,
  revoked_at timestamptz,
  billing_provider text,
  provider_payment_id text
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.user_entitlements'::regclass AND conname = 'user_entitlements_user_id_fkey') THEN
    ALTER TABLE public.user_entitlements ADD CONSTRAINT user_entitlements_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS user_entitlements_user_product_uq ON public.user_entitlements USING btree (user_id, product_id) WHERE ((status = 'active'::text) AND (product_id IS NOT NULL));

ALTER TABLE public.user_entitlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_bypass_delete ON public.user_entitlements;
CREATE POLICY admin_bypass_delete ON public.user_entitlements
  FOR DELETE TO authenticated
  USING (rpc_private.is_admin());

DROP POLICY IF EXISTS admin_bypass_insert ON public.user_entitlements;
CREATE POLICY admin_bypass_insert ON public.user_entitlements
  FOR INSERT TO authenticated
  WITH CHECK (rpc_private.is_admin());

DROP POLICY IF EXISTS admin_bypass_select ON public.user_entitlements;
CREATE POLICY admin_bypass_select ON public.user_entitlements
  FOR SELECT TO authenticated
  USING (rpc_private.is_admin());

DROP POLICY IF EXISTS admin_bypass_update ON public.user_entitlements;
CREATE POLICY admin_bypass_update ON public.user_entitlements
  FOR UPDATE TO authenticated
  USING (rpc_private.is_admin())
  WITH CHECK (rpc_private.is_admin());

DROP POLICY IF EXISTS auth_read_user_entitlements ON public.user_entitlements;
CREATE POLICY auth_read_user_entitlements ON public.user_entitlements
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS require_privileged_aal2 ON public.user_entitlements;
CREATE POLICY require_privileged_aal2 ON public.user_entitlements
  FOR ALL TO authenticated
  USING (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied))
  WITH CHECK (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

-- =====================================================================
-- public.store_orders (22 columns, 3 constraints, 9 indexes,
-- 3 policies, no triggers; RLS enabled, not forced)
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.store_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  status text NOT NULL DEFAULT 'pending'::text,
  total_cents integer NOT NULL DEFAULT 0,
  stripe_session_id text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  shipping_address jsonb DEFAULT '{}'::jsonb,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  billing_provider text,
  provider_invoice_id text,
  checkout_attempt_id uuid,
  provider_session_id text,
  guest_name text,
  guest_email text,
  confirmation_token text,
  provider_payment_id text,
  payment_failure_reason text,
  receipt_sent_at timestamptz,
  coupon_code text,
  discount_cents integer NOT NULL DEFAULT 0
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.store_orders'::regclass AND conname = 'store_orders_user_id_fkey') THEN
    ALTER TABLE public.store_orders ADD CONSTRAINT store_orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.store_orders'::regclass AND conname = 'store_orders_status_check') THEN
    ALTER TABLE public.store_orders ADD CONSTRAINT store_orders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'paid'::text, 'fulfilled'::text, 'refunded'::text, 'cancelled'::text, 'failed'::text, 'shipped'::text, 'delivered'::text, 'payment_pending'::text, 'payment_failed'::text])));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_store_orders_status ON public.store_orders USING btree (status);
CREATE INDEX IF NOT EXISTS idx_store_orders_user ON public.store_orders USING btree (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS store_orders_checkout_attempt_uidx ON public.store_orders USING btree (checkout_attempt_id) WHERE (checkout_attempt_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS store_orders_confirmation_token_idx ON public.store_orders USING btree (confirmation_token) WHERE (confirmation_token IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS store_orders_confirmation_token_unique ON public.store_orders USING btree (confirmation_token) WHERE (confirmation_token IS NOT NULL);
CREATE INDEX IF NOT EXISTS store_orders_guest_email_idx ON public.store_orders USING btree (lower(guest_email)) WHERE (guest_email IS NOT NULL);
CREATE INDEX IF NOT EXISTS store_orders_provider_session_id_idx ON public.store_orders USING btree (provider_session_id) WHERE (provider_session_id IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS store_orders_stripe_session_id_uq ON public.store_orders USING btree (stripe_session_id) WHERE (stripe_session_id IS NOT NULL);

ALTER TABLE public.store_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role manages store_orders" ON public.store_orders;
CREATE POLICY "Service role manages store_orders" ON public.store_orders
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS admin_all ON public.store_orders;
CREATE POLICY admin_all ON public.store_orders
  FOR ALL TO public
  USING ((EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'staff'::text]))))));

DROP POLICY IF EXISTS user_own ON public.store_orders;
CREATE POLICY user_own ON public.store_orders
  FOR ALL TO public
  USING ((user_id = ( SELECT auth.uid() AS uid)))
  WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
