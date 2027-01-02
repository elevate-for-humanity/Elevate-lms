DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref='isdgjcdabhxxozarmxta') THEN RAISE EXCEPTION 'QA identity mismatch'; END IF; END $$;
CREATE TABLE IF NOT EXISTS public.agreement_versions (
id uuid PRIMARY KEY DEFAULT gen_random_uuid(), agreement_type text NOT NULL, version text NOT NULL DEFAULT '1.0', current_version text NOT NULL DEFAULT '1.0', is_current boolean NOT NULL DEFAULT true, document_url text NOT NULL, document_hash text, effective_date date NOT NULL DEFAULT CURRENT_DATE, expiry_date date, summary_of_changes text, requires_re_acceptance boolean DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES auth.users(id), UNIQUE(agreement_type,version));
CREATE TABLE IF NOT EXISTS public.instructor_curriculum_licenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  agreement_type TEXT NOT NULL DEFAULT 'instructor_curriculum_ip',
  agreement_version TEXT NOT NULL,
  agreement_hash TEXT NOT NULL,
  -- Snapshot of the teaching scope at issuance, e.g.
  -- {"course_ids": ["<uuid>"], "program_ids": ["<uuid>"]}.
  -- Live instructor_assignments rows remain the authority for course scope.
  scope JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- New immutable signing evidence for this issuance; the original ledger stays intact.
  signature_receipt JSONB NOT NULL,
  CHECK (jsonb_typeof(signature_receipt) = 'object'
    AND signature_receipt ?& ARRAY['acceptanceId','signedAt','signerName','signerEmail','method','signature','ipAddress','userAgent']),
  -- Pseudonymous reference shown on instructor views (never a name or email).
  license_reference TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES auth.users(id),
  revoked_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT instructor_curriculum_licenses_reference_unique
    UNIQUE (license_reference)
);

-- At most one active license per instructor, agreement type and version.
CREATE UNIQUE INDEX IF NOT EXISTS instructor_curriculum_licenses_one_active
  ON public.instructor_curriculum_licenses (user_id, agreement_type, agreement_version)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS instructor_curriculum_licenses_user_idx
  ON public.instructor_curriculum_licenses (user_id);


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


ALTER TABLE public.agreement_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instructor_curriculum_licenses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agreement_versions, public.instructor_curriculum_licenses,public.user_entitlements,public.store_orders FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.agreement_versions,public.instructor_curriculum_licenses,public.user_entitlements,public.store_orders TO service_role;
GRANT SELECT ON public.agreement_versions,public.instructor_curriculum_licenses,public.user_entitlements,public.store_orders TO authenticated;
CREATE POLICY qa_agreement_versions_read ON public.agreement_versions FOR SELECT TO authenticated USING (true);
CREATE POLICY qa_curriculum_license_owner_read ON public.instructor_curriculum_licenses FOR SELECT TO authenticated USING (user_id=(SELECT auth.uid()));
CREATE POLICY qa_entitlements_owner_read ON public.user_entitlements FOR SELECT TO authenticated USING (user_id=(SELECT auth.uid()));
CREATE POLICY qa_store_orders_owner_read ON public.store_orders FOR SELECT TO authenticated USING (user_id=(SELECT auth.uid()));
CREATE OR REPLACE FUNCTION rpc_private.preserve_instructor_signature_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW.signature_receipt IS DISTINCT FROM OLD.signature_receipt THEN
   RAISE EXCEPTION 'Instructor signature receipts are immutable';
 END IF;
 IF TG_OP='INSERT'
   AND nullif(btrim(coalesce(NEW.signature_receipt->>'renewalLicenseId','')), '') IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.instructor_curriculum_licenses prior
     WHERE prior.user_id=NEW.user_id AND prior.agreement_type=NEW.agreement_type
       AND prior.agreement_version=NEW.agreement_version AND prior.status='revoked'
   ) THEN
   RAISE EXCEPTION 'A first license cannot reference a revoked license';
 END IF;
 IF TG_OP='INSERT' AND EXISTS (
   SELECT 1 FROM public.instructor_curriculum_licenses prior
   WHERE prior.user_id=NEW.user_id AND prior.agreement_type=NEW.agreement_type
     AND prior.agreement_version=NEW.agreement_version AND prior.status='revoked'
 ) AND (NEW.signature_receipt->>'renewalLicenseId') IS DISTINCT FROM (
   SELECT prior.id::text FROM public.instructor_curriculum_licenses prior
   WHERE prior.user_id=NEW.user_id AND prior.agreement_type=NEW.agreement_type
     AND prior.agreement_version=NEW.agreement_version AND prior.status='revoked'
   ORDER BY prior.created_at DESC LIMIT 1
 ) THEN
   RAISE EXCEPTION 'Signature must acknowledge the current revoked license';
 END IF;
 IF TG_OP='INSERT' AND EXISTS (
   SELECT 1 FROM public.instructor_curriculum_licenses prior
   WHERE prior.user_id=NEW.user_id AND prior.agreement_type=NEW.agreement_type
     AND prior.agreement_version=NEW.agreement_version AND prior.status='revoked'
     AND (prior.revoked_at IS NULL OR
       (NEW.signature_receipt->>'signedAt')::timestamptz <= prior.revoked_at)
 ) THEN
   RAISE EXCEPTION 'Signature receipt must postdate revocation';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION rpc_private.preserve_instructor_signature_receipt() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS instructor_signature_receipt_immutable ON public.instructor_curriculum_licenses;
CREATE TRIGGER instructor_signature_receipt_immutable
 BEFORE INSERT OR UPDATE ON public.instructor_curriculum_licenses
 FOR EACH ROW EXECUTE FUNCTION rpc_private.preserve_instructor_signature_receipt();


