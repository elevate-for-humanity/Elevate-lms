-- 20260812123441_restrict_sensitive_unchecked_security_definer_rpcs: record of the migration applied to production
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

-- Restrict SECURITY DEFINER functions that expose sensitive data or privileged mutations
-- and contain no caller authorization checks. Preserve trusted server-side access.

REVOKE EXECUTE ON FUNCTION public.encrypt_ssn(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.encrypt_ssn(text,text) TO service_role;

REVOKE EXECUTE ON FUNCTION public.get_revenue_all_time() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_revenue_all_time() TO service_role;

REVOKE EXECUTE ON FUNCTION public.get_revenue_last_month() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_revenue_last_month() TO service_role;

REVOKE EXECUTE ON FUNCTION public.get_revenue_this_month() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_revenue_this_month() TO service_role;

REVOKE EXECUTE ON FUNCTION public.admin_inactive_learners(integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_inactive_learners(integer,integer) TO service_role;

REVOKE EXECUTE ON FUNCTION public.archive_stale_applications(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_stale_applications(integer) TO service_role;

REVOKE EXECUTE ON FUNCTION public.enqueue_notification(text,text,jsonb,text,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_notification(text,text,jsonb,text,uuid,timestamptz) TO service_role;

REVOKE EXECUTE ON FUNCTION public.generate_notification_token(text,text,uuid,text,integer,integer,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_notification_token(text,text,uuid,text,integer,integer,jsonb) TO service_role;

REVOKE EXECUTE ON FUNCTION public.get_tax_appointment_stats(date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_tax_appointment_stats(date,date) TO service_role;

REVOKE EXECUTE ON FUNCTION public.get_tax_document_stats(timestamptz,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_tax_document_stats(timestamptz,timestamptz) TO service_role;
