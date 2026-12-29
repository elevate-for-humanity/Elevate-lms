-- 20260820024619_government_audit_rls_and_rpc_boundary_20260819: record of the migration applied to production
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

-- Close direct API execution of trigger-only SECURITY DEFINER functions.
REVOKE ALL ON FUNCTION public.audit_participant_funding_authorization() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.audit_participant_funding_authorization() TO service_role;
REVOKE ALL ON FUNCTION public.enforce_profile_funding_confirmation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_profile_funding_confirmation() TO service_role;

-- Public certificate verification does not need definer rights because both source tables
-- already have explicit public verification SELECT policies. Preserve public behavior with
-- caller privileges instead of owner privileges.
ALTER FUNCTION public.verify_certificate_integrity(text) SECURITY INVOKER;
REVOKE ALL ON FUNCTION public.verify_certificate_integrity(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_certificate_integrity(text) TO anon, authenticated, service_role;

-- Funding authorization audit: immutable to clients; participants may see their own history,
-- privileged staff may inspect it, and service_role owns maintenance access.
DROP POLICY IF EXISTS participant_funding_authorization_audit_read ON public.participant_funding_authorization_audit;
CREATE POLICY participant_funding_authorization_audit_read
ON public.participant_funding_authorization_audit
FOR SELECT TO authenticated
USING (participant_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS participant_funding_authorization_audit_service ON public.participant_funding_authorization_audit;
CREATE POLICY participant_funding_authorization_audit_service
ON public.participant_funding_authorization_audit
FOR ALL TO service_role
USING (true) WITH CHECK (true);

-- Regulatory status is public only when explicitly approved for public claims; admins/service
-- can inspect and maintain every row. This matches the purpose of public_program_compliance.
DROP POLICY IF EXISTS program_regulatory_status_public_read ON public.program_regulatory_status;
CREATE POLICY program_regulatory_status_public_read
ON public.program_regulatory_status
FOR SELECT TO anon, authenticated
USING (public_claim_allowed = true);
DROP POLICY IF EXISTS program_regulatory_status_admin_manage ON public.program_regulatory_status;
CREATE POLICY program_regulatory_status_admin_manage
ON public.program_regulatory_status
FOR ALL TO authenticated
USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS program_regulatory_status_service ON public.program_regulatory_status;
CREATE POLICY program_regulatory_status_service
ON public.program_regulatory_status
FOR ALL TO service_role
USING (true) WITH CHECK (true);

-- Claim evidence contains verification metadata and is not a public content table. Keep it
-- restricted to privileged staff/service role; public claims flow through the curated view.
DROP POLICY IF EXISTS program_claim_evidence_admin_manage ON public.program_claim_evidence;
CREATE POLICY program_claim_evidence_admin_manage
ON public.program_claim_evidence
FOR ALL TO authenticated
USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS program_claim_evidence_service ON public.program_claim_evidence;
CREATE POLICY program_claim_evidence_service
ON public.program_claim_evidence
FOR ALL TO service_role
USING (true) WITH CHECK (true);

-- Make the compliance view obey caller RLS rather than silently using view-owner privileges.
ALTER VIEW public.public_program_compliance SET (security_invoker = true);
