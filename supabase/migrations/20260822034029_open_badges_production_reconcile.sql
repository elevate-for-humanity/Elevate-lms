-- 20260822034029_open_badges_production_reconcile: record of the migration applied to production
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

ALTER TABLE learner_credentials
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE credentials c
SET
  open_badges_enabled = true,
  open_badges_version = COALESCE(c.open_badges_version, '3.0'),
  achievement_type = COALESCE(c.achievement_type, 'Certificate'),
  achievement_criteria_narrative = COALESCE(
    c.achievement_criteria_narrative,
    'Awarded after the learner successfully completes the applicable Elevate for Humanity program or course requirements.'
  ),
  issuing_authority = COALESCE(c.issuing_authority, cp.name)
FROM credentialing_partners cp
WHERE c.partner_id = cp.id
  AND cp.type = 'internal';
