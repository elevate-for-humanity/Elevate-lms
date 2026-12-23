-- partner_invoices (Dec 23, 2026 — partner dashboard invoicing)
--
-- Elizabeth's order: employers and host shops must be able to invoice
-- Elevate for Humanity from their own dashboards. Until now neither
-- could: the Employer portal had no invoicing at all, and the Host Shop
-- dashboard only generated a one-off PDF "finance request" document
-- (partner_documents) with no invoice number, line items, or lifecycle.
--
-- This table is the partner-issued counterpart of billing_invoices
-- (which records invoices Elevate issues TO customers through
-- QuickBooks / PayPal). Direction is reversed here: the partner issues
-- the invoice, Elevate pays it, and the payment is recorded against the
-- same QuickBooks / PayPal rails via payment_provider +
-- payment_reference when Admin marks the invoice paid. Column names and
-- conventions (invoice_number, total_cents, currency, status, due_at,
-- paid_at) deliberately mirror billing_invoices so the two ledgers read
-- the same way. No amounts, fee schedules, or agreement terms are
-- seeded: every amount is entered by the partner creating the invoice.
--
-- Employers and host shops are separate partner models and stay
-- separate here: partner_kind discriminates the row, partner_id is the
-- employers.id (kind = 'employer') or the partners.id
-- (kind = 'host_shop'), and the RLS policies below scope each kind to
-- its own ownership table (employers.owner_user_id for employers,
-- partner_users for host shops). A partner can never set status 'paid'
-- or write the payment fields — those transitions belong to Admin.
--
-- Defensive/idempotent, following the house pattern (see
-- 20261220201000_holder_student_pace_targets.sql).

CREATE TABLE IF NOT EXISTS public.partner_invoices (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_kind      text        NOT NULL CHECK (partner_kind IN ('employer', 'host_shop')),
  partner_id        uuid        NOT NULL,
  partner_name      text        NOT NULL DEFAULT '',
  created_by        uuid        NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  invoice_number    text        UNIQUE,
  line_items        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  total_cents       bigint      NOT NULL CHECK (total_cents >= 0),
  currency          text        NOT NULL DEFAULT 'USD',
  status            text        NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'sent', 'paid', 'void')),
  due_at            date,
  sent_at           timestamptz,
  paid_at           timestamptz,
  payment_provider  text        CHECK (payment_provider IS NULL OR payment_provider IN ('quickbooks', 'paypal')),
  payment_reference text,
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS public.partner_invoice_number_seq;

CREATE INDEX IF NOT EXISTS idx_partner_invoices_partner
  ON public.partner_invoices(partner_kind, partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_invoices_status
  ON public.partner_invoices(status);

-- Invoice numbers: EMP-YYYY-00001 for employers, HS-YYYY-00001 for host
-- shops, assigned by trigger when the caller does not supply one.
CREATE OR REPLACE FUNCTION public.set_partner_invoice_number()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.invoice_number IS NULL THEN
    NEW.invoice_number :=
      (CASE NEW.partner_kind WHEN 'employer' THEN 'EMP' ELSE 'HS' END)
      || '-' || to_char(now(), 'YYYY')
      || '-' || lpad(nextval('public.partner_invoice_number_seq')::text, 5, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_partner_invoices_number ON public.partner_invoices;
CREATE TRIGGER trg_partner_invoices_number
  BEFORE INSERT ON public.partner_invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_partner_invoice_number();

CREATE OR REPLACE FUNCTION public.set_partner_invoices_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$;

DROP TRIGGER IF EXISTS trg_partner_invoices_updated_at ON public.partner_invoices;
CREATE TRIGGER trg_partner_invoices_updated_at
  BEFORE UPDATE ON public.partner_invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_partner_invoices_updated_at();

-- Table privileges: RLS policies decide which rows, but the
-- authenticated role still needs table GRANTs before PostgREST will
-- touch the table at all (a missing GRANT surfaces as 42501 regardless
-- of policies — the same break that hit tax_return_documents).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.partner_invoices TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.partner_invoices TO service_role;
GRANT USAGE ON SEQUENCE public.partner_invoice_number_seq TO authenticated;
GRANT USAGE ON SEQUENCE public.partner_invoice_number_seq TO service_role;

ALTER TABLE public.partner_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_partner_invoices"          ON public.partner_invoices;
DROP POLICY IF EXISTS "employer_own_partner_invoices_select" ON public.partner_invoices;
DROP POLICY IF EXISTS "employer_own_partner_invoices_insert" ON public.partner_invoices;
DROP POLICY IF EXISTS "employer_own_partner_invoices_update" ON public.partner_invoices;
DROP POLICY IF EXISTS "employer_own_partner_invoices_delete" ON public.partner_invoices;
DROP POLICY IF EXISTS "hostshop_own_partner_invoices_select" ON public.partner_invoices;
DROP POLICY IF EXISTS "hostshop_own_partner_invoices_insert" ON public.partner_invoices;
DROP POLICY IF EXISTS "hostshop_own_partner_invoices_update" ON public.partner_invoices;
DROP POLICY IF EXISTS "hostshop_own_partner_invoices_delete" ON public.partner_invoices;

-- Admin / staff: full access (this is how an invoice gets marked paid,
-- with the QuickBooks / PayPal payment reference recorded).
CREATE POLICY "admin_all_partner_invoices" ON public.partner_invoices
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND role IN ('admin', 'super_admin', 'staff')
    )
  );

-- Employers: only their own employer-kind invoices. The WITH CHECK
-- clauses make 'paid' unreachable for partners: a partner update may
-- only land in draft/sent/void and may never carry payment fields.
CREATE POLICY "employer_own_partner_invoices_select" ON public.partner_invoices
  FOR SELECT TO authenticated
  USING (
    partner_kind = 'employer'
    AND EXISTS (
      SELECT 1 FROM public.employers e
      WHERE e.id = partner_id AND e.owner_user_id = auth.uid()
    )
  );

CREATE POLICY "employer_own_partner_invoices_insert" ON public.partner_invoices
  FOR INSERT TO authenticated
  WITH CHECK (
    partner_kind = 'employer'
    AND created_by = auth.uid()
    AND status = 'draft'
    AND paid_at IS NULL
    AND payment_provider IS NULL
    AND EXISTS (
      SELECT 1 FROM public.employers e
      WHERE e.id = partner_id AND e.owner_user_id = auth.uid()
    )
  );

CREATE POLICY "employer_own_partner_invoices_update" ON public.partner_invoices
  FOR UPDATE TO authenticated
  USING (
    partner_kind = 'employer'
    AND status IN ('draft', 'sent')
    AND EXISTS (
      SELECT 1 FROM public.employers e
      WHERE e.id = partner_id AND e.owner_user_id = auth.uid()
    )
  )
  WITH CHECK (
    partner_kind = 'employer'
    AND status IN ('draft', 'sent', 'void')
    AND paid_at IS NULL
    AND payment_provider IS NULL
    AND EXISTS (
      SELECT 1 FROM public.employers e
      WHERE e.id = partner_id AND e.owner_user_id = auth.uid()
    )
  );

CREATE POLICY "employer_own_partner_invoices_delete" ON public.partner_invoices
  FOR DELETE TO authenticated
  USING (
    partner_kind = 'employer'
    AND status = 'draft'
    AND EXISTS (
      SELECT 1 FROM public.employers e
      WHERE e.id = partner_id AND e.owner_user_id = auth.uid()
    )
  );

-- Host shops: only their own host-shop-kind invoices, via partner_users.
CREATE POLICY "hostshop_own_partner_invoices_select" ON public.partner_invoices
  FOR SELECT TO authenticated
  USING (
    partner_kind = 'host_shop'
    AND partner_id IN (
      SELECT partner_id FROM public.partner_users
      WHERE user_id = auth.uid() AND status = 'active'
    )
  );

CREATE POLICY "hostshop_own_partner_invoices_insert" ON public.partner_invoices
  FOR INSERT TO authenticated
  WITH CHECK (
    partner_kind = 'host_shop'
    AND created_by = auth.uid()
    AND status = 'draft'
    AND paid_at IS NULL
    AND payment_provider IS NULL
    AND partner_id IN (
      SELECT partner_id FROM public.partner_users
      WHERE user_id = auth.uid() AND status = 'active'
    )
  );

CREATE POLICY "hostshop_own_partner_invoices_update" ON public.partner_invoices
  FOR UPDATE TO authenticated
  USING (
    partner_kind = 'host_shop'
    AND status IN ('draft', 'sent')
    AND partner_id IN (
      SELECT partner_id FROM public.partner_users
      WHERE user_id = auth.uid() AND status = 'active'
    )
  )
  WITH CHECK (
    partner_kind = 'host_shop'
    AND status IN ('draft', 'sent', 'void')
    AND paid_at IS NULL
    AND payment_provider IS NULL
    AND partner_id IN (
      SELECT partner_id FROM public.partner_users
      WHERE user_id = auth.uid() AND status = 'active'
    )
  );

CREATE POLICY "hostshop_own_partner_invoices_delete" ON public.partner_invoices
  FOR DELETE TO authenticated
  USING (
    partner_kind = 'host_shop'
    AND status = 'draft'
    AND partner_id IN (
      SELECT partner_id FROM public.partner_users
      WHERE user_id = auth.uid() AND status = 'active'
    )
  );
