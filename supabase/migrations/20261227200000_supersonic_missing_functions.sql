-- Supersonic missing functions (Dec 27, 2026) — the four gaps the
-- function-parity census proved genuinely missing (audit-defense product,
-- payroll-network W-2 import, in-software payment of tax owed, desk
-- reference) get their data layer here.
--
-- 1. tax_return_events: widen the event_type CHECK (the Dec-12 workspace
--    list) so the new audited actions — and 'w2_confirmed', which the W-2
--    confirm route already writes — are inside the vocabulary.
-- 2. tax_audit_defense_enrollments / tax_audit_defense_claims: the
--    product record and the notice-claim intake. Price is the owner's
--    ruling: price_cents is NULL and enrollments are 'reserved_unpriced'
--    until she sets it. Nothing in this migration invents a price.
-- 3. tax_liability_payments: customer-reported payments of tax owed,
--    made to the IRS through IRS-authorized channels only, with the
--    IRS-issued confirmation reference recorded on the return.
-- 4. tax_w2_imports: payroll-import attempts — the portal-document path
--    (available today) and partner-network attempts, which record the
--    partner gate instead of faking a connection.
--
-- RLS mirrors tax_return_documents: the owning customer reads/writes
-- their own rows; office reads go through the office API's admin client
-- with office scoping enforced in code (the office-access pattern).

-- ── 1. Event vocabulary ──────────────────────────────────────────────
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.tax_return_events'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%document_uploaded%'
  LOOP
    EXECUTE format('ALTER TABLE public.tax_return_events DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.tax_return_events
  ADD CONSTRAINT tax_return_events_event_type_check
  CHECK (event_type IN (
    'document_uploaded', 'document_downloaded', 'document_deleted',
    'packet_generated', 'tracker_state_reported',
    'w2_confirmed',
    'audit_defense_enrolled', 'audit_defense_claim_filed',
    'tax_payment_recorded',
    'w2_payroll_import_started', 'w2_payroll_import_confirmed'
  ));

-- ── 2. Audit defense ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tax_audit_defense_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_return_id uuid NOT NULL UNIQUE REFERENCES public.tax_returns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  office_id uuid,
  tax_year int NOT NULL,
  status text NOT NULL DEFAULT 'reserved_unpriced' CHECK (status IN (
    'reserved_unpriced', 'active', 'declined', 'cancelled'
  )),
  price_cents int CHECK (price_cents IS NULL OR price_cents >= 0),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tax_audit_defense_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL REFERENCES public.tax_audit_defense_enrollments(id) ON DELETE CASCADE,
  tax_return_id uuid NOT NULL REFERENCES public.tax_returns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  office_id uuid,
  notice_type text NOT NULL CHECK (notice_type IN (
    'examination', 'cp_notice', 'notice_of_deficiency', 'penalty_notice', 'other'
  )),
  notice_date date NOT NULL,
  description text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 4000),
  status text NOT NULL DEFAULT 'received' CHECK (status IN (
    'received', 'in_review', 'responded', 'closed'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tax_audit_defense_claims_office_idx
  ON public.tax_audit_defense_claims (office_id, created_at DESC);
CREATE INDEX IF NOT EXISTS tax_audit_defense_claims_return_idx
  ON public.tax_audit_defense_claims (tax_return_id, created_at DESC);

-- ── 3. Tax liability payments ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tax_liability_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_return_id uuid NOT NULL REFERENCES public.tax_returns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN (
    'irs_direct_pay', 'eftps', 'irs_card_processor', 'check_with_voucher'
  )),
  amount_cents int NOT NULL CHECK (amount_cents > 0),
  confirmation_reference text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'reported_paid' CHECK (status IN (
    'initiated', 'reported_paid'
  )),
  paid_on date,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tax_liability_payments_return_idx
  ON public.tax_liability_payments (tax_return_id, created_at DESC);

-- ── 4. W-2 payroll imports ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tax_w2_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tax_return_id uuid NOT NULL REFERENCES public.tax_returns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  provider_id text NOT NULL,
  status text NOT NULL CHECK (status IN (
    'guided_steps_issued', 'awaiting_document', 'confirmed',
    'provider_not_connected', 'failed'
  )),
  employer_name text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tax_w2_imports_return_idx
  ON public.tax_w2_imports (tax_return_id, created_at DESC);

-- ── RLS: owner-scoped, mirroring tax_return_documents ───────────────
ALTER TABLE public.tax_audit_defense_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_audit_defense_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_liability_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tax_w2_imports ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tax_audit_defense_enrollments',
    'tax_audit_defense_claims',
    'tax_liability_payments',
    'tax_w2_imports'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_select', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()))',
      t || '_owner_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_insert', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (
         user_id = (SELECT auth.uid())
         AND EXISTS (
           SELECT 1 FROM public.tax_returns r
           WHERE r.id = tax_return_id
             AND r.created_by_user_id = (SELECT auth.uid())
             AND r.service_type = ''self_file''
         ))',
      t || '_owner_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_update', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()))',
      t || '_owner_update', t);
  END LOOP;
END $$;

-- The authenticated role needs the table privileges the policies assume
-- (the Dec-24 grant-layer lesson: policies without grants are dead code).
GRANT SELECT, INSERT, UPDATE ON public.tax_audit_defense_enrollments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tax_audit_defense_claims TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tax_liability_payments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tax_w2_imports TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tax_audit_defense_enrollments TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.tax_audit_defense_claims TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.tax_liability_payments TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.tax_w2_imports TO service_role;
