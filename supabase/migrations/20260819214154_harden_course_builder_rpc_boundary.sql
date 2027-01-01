-- 20260819214154_harden_course_builder_rpc_boundary: record of the migration applied to production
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

BEGIN;

DROP POLICY IF EXISTS course_generation_jobs_admin_all ON public.course_generation_jobs;
CREATE POLICY course_generation_jobs_admin_all ON public.course_generation_jobs
FOR ALL TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS course_publish_audits_admin_all ON public.course_publish_audits;
CREATE POLICY course_publish_audits_admin_all ON public.course_publish_audits
FOR ALL TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

REVOKE EXECUTE ON FUNCTION public.can_publish_course(uuid) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.create_organization_course(text,text) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.add_organization_course_lesson(uuid,text,text) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.publish_organization_course(uuid) FROM anon, authenticated;

GRANT EXECUTE ON FUNCTION public.can_publish_course(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_organization_course(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.add_organization_course_lesson(uuid,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.publish_organization_course(uuid) TO service_role;

COMMIT;
