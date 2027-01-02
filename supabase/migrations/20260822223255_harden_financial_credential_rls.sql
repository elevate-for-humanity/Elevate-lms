-- 20260822223255_harden_financial_credential_rls: record of the migration applied to production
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

DROP POLICY IF EXISTS "Allow authenticated insert" ON public.invoices;
DROP POLICY IF EXISTS "Allow authenticated read" ON public.invoices;
DROP POLICY IF EXISTS admin_all ON public.invoices;
DROP POLICY IF EXISTS admin_bypass_select ON public.invoices;
DROP POLICY IF EXISTS admin_bypass_insert ON public.invoices;
DROP POLICY IF EXISTS admin_bypass_update ON public.invoices;
DROP POLICY IF EXISTS admin_bypass_delete ON public.invoices;
DROP POLICY IF EXISTS admins_only ON public.invoices;
DROP POLICY IF EXISTS auth_read_invoices ON public.invoices;
DROP POLICY IF EXISTS invoices_tenant_select ON public.invoices;
DROP POLICY IF EXISTS invoices_tenant_insert ON public.invoices;
DROP POLICY IF EXISTS invoices_tenant_update ON public.invoices;
DROP POLICY IF EXISTS invoices_admin_all ON public.invoices;
CREATE POLICY invoices_admin_all ON public.invoices FOR ALL TO authenticated
USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()))
WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()));

DROP POLICY IF EXISTS admin_bypass_select ON public.subscriptions;
DROP POLICY IF EXISTS admin_bypass_insert ON public.subscriptions;
DROP POLICY IF EXISTS admin_bypass_update ON public.subscriptions;
DROP POLICY IF EXISTS admin_bypass_delete ON public.subscriptions;
DROP POLICY IF EXISTS admins_only ON public.subscriptions;
DROP POLICY IF EXISTS auth_read_subscriptions ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_tenant_select ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_tenant_insert ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_tenant_update ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_admin_all ON public.subscriptions;
DROP POLICY IF EXISTS subscriptions_user_read ON public.subscriptions;
CREATE POLICY subscriptions_user_read ON public.subscriptions FOR SELECT TO authenticated
USING (user_id = auth.uid());
CREATE POLICY subscriptions_admin_all ON public.subscriptions FOR ALL TO authenticated
USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()))
WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()));

DROP POLICY IF EXISTS admin_bypass_select ON public.payment_plans;
DROP POLICY IF EXISTS admin_bypass_insert ON public.payment_plans;
DROP POLICY IF EXISTS admin_bypass_update ON public.payment_plans;
DROP POLICY IF EXISTS admin_bypass_delete ON public.payment_plans;
DROP POLICY IF EXISTS auth_read_payment_plans ON public.payment_plans;
DROP POLICY IF EXISTS payment_plans_admin_all ON public.payment_plans;
DROP POLICY IF EXISTS payment_plans_tenant_select ON public.payment_plans;
DROP POLICY IF EXISTS payment_plans_tenant_insert ON public.payment_plans;
DROP POLICY IF EXISTS payment_plans_tenant_update ON public.payment_plans;
DROP POLICY IF EXISTS payment_plans_user_read ON public.payment_plans;
CREATE POLICY payment_plans_user_read ON public.payment_plans FOR SELECT TO authenticated
USING (user_id = auth.uid());
CREATE POLICY payment_plans_admin_all ON public.payment_plans FOR ALL TO authenticated
USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()))
WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()));

DROP POLICY IF EXISTS admin_bypass_select ON public.billing_cycles;
DROP POLICY IF EXISTS admin_bypass_insert ON public.billing_cycles;
DROP POLICY IF EXISTS admin_bypass_update ON public.billing_cycles;
DROP POLICY IF EXISTS admin_bypass_delete ON public.billing_cycles;
DROP POLICY IF EXISTS admins_only ON public.billing_cycles;
DROP POLICY IF EXISTS auth_read_billing_cycles ON public.billing_cycles;
DROP POLICY IF EXISTS billing_cycles_tenant_select ON public.billing_cycles;
DROP POLICY IF EXISTS billing_cycles_tenant_insert ON public.billing_cycles;
DROP POLICY IF EXISTS billing_cycles_tenant_update ON public.billing_cycles;
DROP POLICY IF EXISTS billing_cycles_admin_all ON public.billing_cycles;
CREATE POLICY billing_cycles_admin_all ON public.billing_cycles FOR ALL TO authenticated
USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()))
WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()));

DROP POLICY IF EXISTS admin_bypass_select ON public.credential_submissions;
DROP POLICY IF EXISTS admin_bypass_insert ON public.credential_submissions;
DROP POLICY IF EXISTS admin_bypass_update ON public.credential_submissions;
DROP POLICY IF EXISTS admin_bypass_delete ON public.credential_submissions;
DROP POLICY IF EXISTS auth_read_credential_submissions ON public.credential_submissions;
DROP POLICY IF EXISTS credential_submissions_admin_all ON public.credential_submissions;
DROP POLICY IF EXISTS credential_submissions_tenant_select ON public.credential_submissions;
DROP POLICY IF EXISTS credential_submissions_tenant_insert ON public.credential_submissions;
DROP POLICY IF EXISTS credential_submissions_tenant_update ON public.credential_submissions;
DROP POLICY IF EXISTS credential_submissions_user_select ON public.credential_submissions;
DROP POLICY IF EXISTS credential_submissions_user_insert ON public.credential_submissions;
DROP POLICY IF EXISTS credential_submissions_user_update ON public.credential_submissions;
CREATE POLICY credential_submissions_user_select ON public.credential_submissions FOR SELECT TO authenticated
USING (user_id = auth.uid());
CREATE POLICY credential_submissions_user_insert ON public.credential_submissions FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid() AND tenant_id = rpc_private.get_current_tenant_id());
CREATE POLICY credential_submissions_user_update ON public.credential_submissions FOR UPDATE TO authenticated
USING (user_id = auth.uid() AND tenant_id = rpc_private.get_current_tenant_id())
WITH CHECK (user_id = auth.uid() AND tenant_id = rpc_private.get_current_tenant_id());
DROP POLICY IF EXISTS credential_submissions_admin_tenant_all ON public.credential_submissions;
CREATE POLICY credential_submissions_admin_tenant_all ON public.credential_submissions FOR ALL TO authenticated
USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()))
WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND tenant_id = rpc_private.get_current_tenant_id()));
