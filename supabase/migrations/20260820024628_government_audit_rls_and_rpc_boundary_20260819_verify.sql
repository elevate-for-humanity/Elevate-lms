-- 20260820024628_government_audit_rls_and_rpc_boundary_20260819_verify: record of the migration applied to production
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

-- Verification-only no-op migration marker for audit chronology.
COMMENT ON TABLE public.participant_funding_authorization_audit IS 'Immutable participant funding authorization audit. Participant/admin read; trigger/service maintenance.';
COMMENT ON TABLE public.program_regulatory_status IS 'Authoritative program regulatory status. Public reads limited to public_claim_allowed rows; privileged maintenance only.';
COMMENT ON TABLE public.program_claim_evidence IS 'Material claim evidence ledger. Privileged maintenance/read only; public claims are exposed through curated compliance projections.';
