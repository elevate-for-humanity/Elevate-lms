-- 20260822033705_open_badges_3_issuance_fields: record of the migration applied to production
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

ALTER TABLE credentials
  ADD COLUMN IF NOT EXISTS open_badges_version TEXT DEFAULT '3.0',
  ADD COLUMN IF NOT EXISTS achievement_type TEXT DEFAULT 'Certificate',
  ADD COLUMN IF NOT EXISTS achievement_criteria_narrative TEXT,
  ADD COLUMN IF NOT EXISTS achievement_criteria_url TEXT,
  ADD COLUMN IF NOT EXISTS badge_image_url TEXT,
  ADD COLUMN IF NOT EXISTS alignment JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE learner_credentials
  ADD COLUMN IF NOT EXISTS open_badge_credential JSONB,
  ADD COLUMN IF NOT EXISTS open_badge_credential_url TEXT,
  ADD COLUMN IF NOT EXISTS open_badge_issued_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS open_badge_proof_type TEXT,
  ADD COLUMN IF NOT EXISTS recipient_identity_hash TEXT,
  ADD COLUMN IF NOT EXISTS open_badge_status TEXT NOT NULL DEFAULT 'not_issued';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'learner_credentials_open_badge_status_check'
  ) THEN
    ALTER TABLE learner_credentials
      ADD CONSTRAINT learner_credentials_open_badge_status_check
      CHECK (open_badge_status IN ('not_issued', 'pending', 'issued', 'revoked', 'expired', 'failed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_lc_open_badge_status
  ON learner_credentials(open_badge_status);

CREATE INDEX IF NOT EXISTS idx_lc_recipient_identity_hash
  ON learner_credentials(recipient_identity_hash)
  WHERE recipient_identity_hash IS NOT NULL;

COMMENT ON COLUMN credentials.open_badges_version IS
  'Open Badges specification version used when this credential is issued natively by Elevate.';
COMMENT ON COLUMN learner_credentials.open_badge_credential IS
  'Signed OpenBadgeCredential JSON-LD document for this learner award.';
COMMENT ON COLUMN learner_credentials.open_badge_credential_url IS
  'Stable public URL where the issued OpenBadgeCredential can be retrieved.';
