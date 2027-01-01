-- 20260730021131_enrollment_v2_tables: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.


-- Enrollment V2 Tables (RLS will be added separately)

CREATE TABLE IF NOT EXISTS enrollment_v2_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  program_id UUID REFERENCES public.training_programs(id) ON DELETE SET NULL,
  program_slug TEXT NOT NULL,
  program_name TEXT NOT NULL,
  confirmation_number TEXT UNIQUE NOT NULL DEFAULT 'ENR-' || upper(substr(gen_random_uuid()::text, 1, 8)),
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  date_of_birth DATE,
  address_line1 TEXT,
  address_city TEXT,
  address_state TEXT,
  address_zip TEXT,
  funding_source TEXT CHECK (funding_source IN ('self', 'wioa', 'snap', 'next_level_jobs', 'employer', 'other')),
  funding_status TEXT DEFAULT 'not_screened' CHECK (funding_status IN ('not_screened', 'screening', 'eligible', 'ineligible', 'pending_verification', 'approved', 'denied')),
  funding_notes TEXT,
  funding_agency_name TEXT,
  funding_case_worker_name TEXT,
  funding_case_worker_email TEXT,
  funding_case_worker_phone TEXT,
  interview_status TEXT DEFAULT 'not_started' CHECK (interview_status IN ('not_started', 'in_progress', 'completed', 'skipped')),
  interview_score INTEGER CHECK (interview_score >= 0 AND interview_score <= 100),
  interview_recommendation TEXT,
  interview_completed_at TIMESTAMPTZ,
  binder_status TEXT DEFAULT 'pending' CHECK (binder_status IN ('pending', 'in_progress', 'complete', 'under_review', 'approved', 'rejected')),
  binder_submitted_at TIMESTAMPTZ,
  binder_reviewed_at TIMESTAMPTZ,
  binder_reviewed_by UUID REFERENCES public.profiles(id),
  agreement_status TEXT DEFAULT 'pending' CHECK (agreement_status IN ('pending', 'sent', 'viewed', 'signed', 'expired')),
  agreement_sent_at TIMESTAMPTZ,
  agreement_viewed_at TIMESTAMPTZ,
  agreement_signed_at TIMESTAMPTZ,
  agreement_expires_at TIMESTAMPTZ,
  enrollment_status TEXT DEFAULT 'application' CHECK (enrollment_status IN ('application', 'under_review', 'approved', 'enrolled', 'active', 'completed', 'dropped', 'withdrawn', 'rejected')),
  enrolled_at TIMESTAMPTZ,
  cohort_id UUID REFERENCES public.cohorts(id) ON DELETE SET NULL,
  start_date DATE,
  completion_date DATE,
  payment_status TEXT DEFAULT 'pending' CHECK (payment_status IN ('pending', 'deposit_paid', 'in_progress', 'paid_in_full', 'funded', 'refunded', 'disputed')),
  payment_plan_type TEXT,
  payment_amount_paid DECIMAL(10,2) DEFAULT 0,
  payment_total_amount DECIMAL(10,2),
  deposit_amount DECIMAL(10,2),
  stripe_session_id TEXT,
  stripe_payment_intent_id TEXT,
  orientation_status TEXT DEFAULT 'pending' CHECK (orientation_status IN ('pending', 'scheduled', 'completed', 'waived')),
  orientation_date TIMESTAMPTZ,
  orientation_completed_at TIMESTAMPTZ,
  orientation_meeting_link TEXT,
  priority_score INTEGER DEFAULT 50 CHECK (priority_score >= 0 AND priority_score <= 100),
  is_urgent BOOLEAN DEFAULT false,
  is_priority BOOLEAN DEFAULT false,
  admin_notes TEXT,
  internal_tags TEXT[],
  source TEXT DEFAULT 'website',
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  referral_partner_id UUID,
  duplicate_of UUID REFERENCES enrollment_v2_applications(id) ON DELETE SET NULL,
  is_duplicate BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  submitted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ev2_profile ON enrollment_v2_applications(profile_id);
CREATE INDEX IF NOT EXISTS idx_ev2_program ON enrollment_v2_applications(program_slug);
CREATE INDEX IF NOT EXISTS idx_ev2_status ON enrollment_v2_applications(enrollment_status);
CREATE INDEX IF NOT EXISTS idx_ev2_binder ON enrollment_v2_applications(binder_status);
CREATE INDEX IF NOT EXISTS idx_ev2_funding ON enrollment_v2_applications(funding_status);
CREATE INDEX IF NOT EXISTS idx_ev2_created ON enrollment_v2_applications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ev2_tenant ON enrollment_v2_applications(tenant_id);
CREATE INDEX IF NOT EXISTS idx_ev2_email ON enrollment_v2_applications(email);

CREATE TABLE IF NOT EXISTS enrollment_v2_agreements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE,
  application_id UUID REFERENCES enrollment_v2_applications(id) ON DELETE CASCADE,
  agreement_type TEXT NOT NULL DEFAULT 'enrollment' CHECK (agreement_type IN ('enrollment', 'payment_plan', 'tuition', 'refund', 'conduct', 'privacy', 'media_release', 'background_check')),
  version TEXT NOT NULL DEFAULT '1.0',
  content TEXT NOT NULL,
  summary TEXT,
  signature_method TEXT DEFAULT 'electronic' CHECK (signature_method IN ('electronic', 'wet', 'verbal')),
  signed_at TIMESTAMPTZ,
  signed_ip_address INET,
  signed_user_agent TEXT,
  signature_data JSONB,
  sent_at TIMESTAMPTZ,
  viewed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  sent_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ev2_agreements_app ON enrollment_v2_agreements(application_id);

CREATE TABLE IF NOT EXISTS enrollment_v2_binder_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE,
  application_id UUID REFERENCES enrollment_v2_applications(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (document_type IN ('government_id', 'high_school_diploma', 'high_school_transcript', 'ged_certificate', 'drivers_license', 'social_security_card', 'birth_certificate', 'proof_of_address', 'prior_cosmetology_license', 'work_permit', 'background_check', 'tb_test', 'drug_screen', 'physical_exam', 'financial_aid_award', 'tax_return', 'pay_stubs', 'employer_letter', 'custom')),
  document_label TEXT,
  file_name TEXT,
  file_url TEXT,
  file_size INTEGER,
  mime_type TEXT,
  uploaded_url TEXT,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'uploaded', 'under_review', 'approved', 'rejected', 'expired', 'waived')),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES public.profiles(id),
  review_notes TEXT,
  is_required BOOLEAN DEFAULT true,
  is_waivable BOOLEAN DEFAULT true,
  waiver_reason TEXT,
  waived_by UUID REFERENCES public.profiles(id),
  waived_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  issued_date DATE,
  expiration_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ev2_docs_app ON enrollment_v2_binder_documents(application_id);
CREATE INDEX IF NOT EXISTS idx_ev2_docs_status ON enrollment_v2_binder_documents(status);

CREATE TABLE IF NOT EXISTS enrollment_v2_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE CASCADE,
  application_id UUID REFERENCES enrollment_v2_applications(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.profiles(id),
  actor_type TEXT DEFAULT 'system' CHECK (actor_type IN ('system', 'student', 'staff', 'admin')),
  event_type TEXT NOT NULL,
  event_data JSONB DEFAULT '{}',
  previous_state JSONB,
  new_state JSONB,
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ev2_audit_app ON enrollment_v2_audit_log(application_id);
CREATE INDEX IF NOT EXISTS idx_ev2_audit_event ON enrollment_v2_audit_log(event_type);
CREATE INDEX IF NOT EXISTS idx_ev2_audit_created ON enrollment_v2_audit_log(created_at DESC);

-- Updated_at trigger
CREATE OR REPLACE FUNCTION update_ev2_timestamp() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER ev2_applications_updated BEFORE UPDATE ON enrollment_v2_applications FOR EACH ROW EXECUTE FUNCTION update_ev2_timestamp();
CREATE OR REPLACE TRIGGER ev2_agreements_updated BEFORE UPDATE ON enrollment_v2_agreements FOR EACH ROW EXECUTE FUNCTION update_ev2_timestamp();
CREATE OR REPLACE TRIGGER ev2_binder_docs_updated BEFORE UPDATE ON enrollment_v2_binder_documents FOR EACH ROW EXECUTE FUNCTION update_ev2_timestamp();

-- Audit trigger
CREATE OR REPLACE FUNCTION ev2_audit_trigger() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO enrollment_v2_audit_log (application_id, actor_type, event_type, new_state)
    VALUES (NEW.id, 'student', TG_ARGV[0], to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    INSERT INTO enrollment_v2_audit_log (application_id, actor_type, event_type, previous_state, new_state)
    VALUES (NEW.id, TG_ARGV[0], TG_ARGV[1], to_jsonb(OLD), to_jsonb(NEW));
    RETURN NEW;
  END IF;
END; $$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE TRIGGER ev2_applications_audit
  AFTER INSERT OR UPDATE ON enrollment_v2_applications
  FOR EACH ROW EXECUTE FUNCTION ev2_audit_trigger('student', 'status_change');
