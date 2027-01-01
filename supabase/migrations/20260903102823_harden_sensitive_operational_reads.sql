-- 20260903102823_harden_sensitive_operational_reads: record of the migration applied to production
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

DROP POLICY IF EXISTS "auth_read_assignment_submissions" ON public.assignment_submissions;
DROP POLICY IF EXISTS "auth_read_attendance_records" ON public.attendance_records;
DROP POLICY IF EXISTS "Admins can read audit failures" ON public.audit_failures;
DROP POLICY IF EXISTS "auth_read_compliance_evidence" ON public.compliance_evidence;
DROP POLICY IF EXISTS "auth_read_complaints" ON public.complaints;
DROP POLICY IF EXISTS "auth_read_critical_audit_logs" ON public.critical_audit_logs;
DROP POLICY IF EXISTS "auth_read_cross_tenant_access" ON public.cross_tenant_access;
DROP POLICY IF EXISTS "auth_read_customer_service_tickets" ON public.customer_service_tickets;
