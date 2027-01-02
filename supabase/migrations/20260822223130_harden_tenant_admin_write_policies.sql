-- 20260822223130_harden_tenant_admin_write_policies: record of the migration applied to production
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

DROP POLICY IF EXISTS admin_bypass_select ON public.lesson_progress;
DROP POLICY IF EXISTS admin_bypass_insert ON public.lesson_progress;
DROP POLICY IF EXISTS admin_bypass_update ON public.lesson_progress;
DROP POLICY IF EXISTS admin_bypass_delete ON public.lesson_progress;
DROP POLICY IF EXISTS lesson_progress_admin ON public.lesson_progress;
DROP POLICY IF EXISTS lesson_progress_select ON public.lesson_progress;
DROP POLICY IF EXISTS lesson_progress_insert ON public.lesson_progress;
DROP POLICY IF EXISTS lesson_progress_update ON public.lesson_progress;
DROP POLICY IF EXISTS lesson_progress_admin_insert ON public.lesson_progress;
DROP POLICY IF EXISTS lesson_progress_admin_update ON public.lesson_progress;
DROP POLICY IF EXISTS lesson_progress_admin_delete ON public.lesson_progress;

CREATE POLICY lesson_progress_admin_insert
ON public.lesson_progress
FOR INSERT TO authenticated
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

CREATE POLICY lesson_progress_admin_update
ON public.lesson_progress
FOR UPDATE TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
)
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

CREATE POLICY lesson_progress_admin_delete
ON public.lesson_progress
FOR DELETE TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

DROP POLICY IF EXISTS admin_bypass_select ON public.shops;
DROP POLICY IF EXISTS admin_bypass_insert ON public.shops;
DROP POLICY IF EXISTS admin_bypass_update ON public.shops;
DROP POLICY IF EXISTS admin_bypass_delete ON public.shops;
DROP POLICY IF EXISTS "Admins can manage shops" ON public.shops;
DROP POLICY IF EXISTS auth_read_shops ON public.shops;
DROP POLICY IF EXISTS shops_tenant_select ON public.shops;
DROP POLICY IF EXISTS shops_tenant_insert ON public.shops;
DROP POLICY IF EXISTS shops_tenant_update ON public.shops;

DROP POLICY IF EXISTS admin_bypass_select ON public.programs;
DROP POLICY IF EXISTS admin_bypass_insert ON public.programs;
DROP POLICY IF EXISTS admin_bypass_update ON public.programs;
DROP POLICY IF EXISTS admin_bypass_delete ON public.programs;
DROP POLICY IF EXISTS "Admins can manage programs" ON public.programs;
DROP POLICY IF EXISTS admins_manage_programs ON public.programs;
DROP POLICY IF EXISTS programs_admin_write ON public.programs;
DROP POLICY IF EXISTS programs_select_admin ON public.programs;
DROP POLICY IF EXISTS programs_insert ON public.programs;
DROP POLICY IF EXISTS programs_update ON public.programs;
DROP POLICY IF EXISTS programs_admin_insert ON public.programs;
DROP POLICY IF EXISTS programs_admin_update ON public.programs;

CREATE POLICY programs_admin_insert
ON public.programs
FOR INSERT TO authenticated
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

CREATE POLICY programs_admin_update
ON public.programs
FOR UPDATE TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
)
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);
