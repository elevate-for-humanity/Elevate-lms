-- 20260818222225_restrict_service_only_security_definer_functions: record of the migration applied to production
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

revoke all on function public.escalate_funding_verification_sla() from public, anon, authenticated; grant execute on function public.escalate_funding_verification_sla() to service_role;
revoke all on function public.escalate_overdue_funding_verifications() from public, anon, authenticated; grant execute on function public.escalate_overdue_funding_verifications() to service_role;
revoke all on function public.expire_stale_exam_authorizations() from public, anon, authenticated; grant execute on function public.expire_stale_exam_authorizations() to service_role;
revoke all on function public.log_audit_table_ddl() from public, anon, authenticated; grant execute on function public.log_audit_table_ddl() to service_role;
revoke all on function public.rls_test_report() from public, anon, authenticated; grant execute on function public.rls_test_report() to service_role;
revoke all on function public.rls_two_tenant_test() from public, anon, authenticated; grant execute on function public.rls_two_tenant_test() to service_role;
revoke all on function public.set_audit_context(text,text,text) from public, anon, authenticated; grant execute on function public.set_audit_context(text,text,text) to service_role;
