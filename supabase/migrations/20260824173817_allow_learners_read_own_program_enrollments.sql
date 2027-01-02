-- 20260824173817_allow_learners_read_own_program_enrollments: record of the migration applied to production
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

-- Keep learner-owned reads available without weakening the privileged-write
-- policies installed by the platform MFA hardening migrations. Those policies
-- intentionally call security_private.privileged_session_mfa_satisfied(); this
-- migration owns only the learner SELECT policy.
DROP POLICY IF EXISTS program_enrollments_owner_read ON public.program_enrollments;
CREATE POLICY program_enrollments_owner_read
ON public.program_enrollments
FOR SELECT
TO authenticated
USING ((SELECT auth.uid()) = COALESCE(user_id, student_id));
