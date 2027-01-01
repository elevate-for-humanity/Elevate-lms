-- 20260822222842_harden_tenant_membership_rls: record of the migration applied to production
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

DROP POLICY IF EXISTS admin_bypass_select ON public.certificates;
DROP POLICY IF EXISTS admin_bypass_insert ON public.certificates;
DROP POLICY IF EXISTS admin_bypass_update ON public.certificates;
DROP POLICY IF EXISTS admin_bypass_delete ON public.certificates;

DROP POLICY IF EXISTS admin_bypass_select ON public.tenant_members;
DROP POLICY IF EXISTS admin_bypass_insert ON public.tenant_members;
DROP POLICY IF EXISTS admin_bypass_update ON public.tenant_members;
DROP POLICY IF EXISTS admin_bypass_delete ON public.tenant_members;
DROP POLICY IF EXISTS auth_read_tenant_members ON public.tenant_members;
DROP POLICY IF EXISTS tenant_members_tenant_select ON public.tenant_members;
DROP POLICY IF EXISTS tenant_members_tenant_insert ON public.tenant_members;
DROP POLICY IF EXISTS tenant_members_tenant_update ON public.tenant_members;
DROP POLICY IF EXISTS tenant_members_admin_select ON public.tenant_members;
DROP POLICY IF EXISTS tenant_members_admin_insert ON public.tenant_members;
DROP POLICY IF EXISTS tenant_members_admin_update ON public.tenant_members;
DROP POLICY IF EXISTS tenant_members_admin_delete ON public.tenant_members;

CREATE POLICY tenant_members_admin_select
ON public.tenant_members
FOR SELECT TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

CREATE POLICY tenant_members_admin_insert
ON public.tenant_members
FOR INSERT TO authenticated
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

CREATE POLICY tenant_members_admin_update
ON public.tenant_members
FOR UPDATE TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
)
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

CREATE POLICY tenant_members_admin_delete
ON public.tenant_members
FOR DELETE TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

DROP POLICY IF EXISTS admin_bypass_select ON public.tenant_memberships;
DROP POLICY IF EXISTS admin_bypass_insert ON public.tenant_memberships;
DROP POLICY IF EXISTS admin_bypass_update ON public.tenant_memberships;
DROP POLICY IF EXISTS admin_bypass_delete ON public.tenant_memberships;
DROP POLICY IF EXISTS auth_read_tenant_memberships ON public.tenant_memberships;
DROP POLICY IF EXISTS tenant_memberships_tenant_select ON public.tenant_memberships;
DROP POLICY IF EXISTS tenant_memberships_tenant_insert ON public.tenant_memberships;
DROP POLICY IF EXISTS tenant_memberships_tenant_update ON public.tenant_memberships;
DROP POLICY IF EXISTS tenant_memberships_own ON public.tenant_memberships;
DROP POLICY IF EXISTS tenant_memberships_admin_select ON public.tenant_memberships;
DROP POLICY IF EXISTS tenant_memberships_admin_insert ON public.tenant_memberships;
DROP POLICY IF EXISTS tenant_memberships_admin_update ON public.tenant_memberships;
DROP POLICY IF EXISTS tenant_memberships_admin_delete ON public.tenant_memberships;

CREATE POLICY tenant_memberships_own
ON public.tenant_memberships
FOR SELECT TO authenticated
USING (user_id = auth.uid());

CREATE POLICY tenant_memberships_admin_select
ON public.tenant_memberships
FOR SELECT TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

CREATE POLICY tenant_memberships_admin_insert
ON public.tenant_memberships
FOR INSERT TO authenticated
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

CREATE POLICY tenant_memberships_admin_update
ON public.tenant_memberships
FOR UPDATE TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
)
WITH CHECK (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);

CREATE POLICY tenant_memberships_admin_delete
ON public.tenant_memberships
FOR DELETE TO authenticated
USING (
  rpc_private.is_super_admin()
  OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id())
);
