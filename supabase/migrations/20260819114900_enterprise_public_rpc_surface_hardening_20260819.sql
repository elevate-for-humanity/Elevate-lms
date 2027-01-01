-- 20260819114900_enterprise_public_rpc_surface_hardening_20260819: record of the migration applied to production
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

-- Remove anonymous/signed-in access to legacy SECURITY DEFINER RPCs that have no current public caller.
REVOKE ALL ON FUNCTION public.sfc_get_status(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sfc_get_status(text) TO service_role;

REVOKE ALL ON FUNCTION public.get_tenant_by_domain(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_tenant_by_domain(text) TO service_role;

-- Defense in depth for service-owned sensitive tables. These tables were already ACL-restricted to service_role.
ALTER TABLE public.ai_operator_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.communications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupon_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_generation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_publish_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dev_studio_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_state_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.apprenticeship_wage_obligations ENABLE ROW LEVEL SECURITY;
