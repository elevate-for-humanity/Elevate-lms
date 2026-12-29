-- 20260724083447_security_fixes_v2: record of the migration applied to production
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

-- Add security audit columns to applications
ALTER TABLE applications 
ADD COLUMN IF NOT EXISTS request_fingerprint TEXT,
ADD COLUMN IF NOT EXISTS submission_ip INET,
ADD COLUMN IF NOT EXISTS submission_user_agent TEXT;

-- Create application submission rate tracking
CREATE TABLE IF NOT EXISTS application_submission_rates (
  id BIGSERIAL PRIMARY KEY,
  normalized_email TEXT NOT NULL,
  normalized_phone TEXT,
  ip_address INET,
  submitted_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for rate limiting queries  
CREATE INDEX IF NOT EXISTS idx_submission_rates_email 
ON application_submission_rates(normalized_email);

CREATE INDEX IF NOT EXISTS idx_submission_rates_ip 
ON application_submission_rates(ip_address);

-- Create application access logs table for IDOR detection
CREATE TABLE IF NOT EXISTS application_access_logs (
  id BIGSERIAL PRIMARY KEY,
  application_id UUID,
  user_id UUID,
  action TEXT NOT NULL,
  ip_address INET,
  user_agent TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_access_logs_app_id 
ON application_access_logs(application_id);

CREATE INDEX IF NOT EXISTS idx_app_access_logs_user_id 
ON application_access_logs(user_id);

-- Create log trigger for application submissions
CREATE OR REPLACE FUNCTION log_application_submission()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO application_access_logs (application_id, action, ip_address, user_agent, metadata)
  VALUES (
    NEW.id,
    'submission_created',
    NEW.submission_ip::INET,
    NEW.submission_user_agent,
    jsonb_build_object(
      'request_fingerprint', NEW.request_fingerprint,
      'status', NEW.status,
      'program', NEW.program
    )
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_log_application_submission ON applications;
CREATE TRIGGER trg_log_application_submission
  AFTER INSERT ON applications
  FOR EACH ROW EXECUTE FUNCTION log_application_submission();
