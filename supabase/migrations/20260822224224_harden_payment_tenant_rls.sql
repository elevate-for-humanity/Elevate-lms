-- 20260822224224_harden_payment_tenant_rls: record of the migration applied to production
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

DROP POLICY IF EXISTS "Admins can view all payments" ON public.payments;
DROP POLICY IF EXISTS "Users can view own payments" ON public.payments;
DROP POLICY IF EXISTS users_own ON public.payments;
DROP POLICY IF EXISTS admin_bypass_select ON public.payments;
DROP POLICY IF EXISTS admin_bypass_insert ON public.payments;
DROP POLICY IF EXISTS admin_bypass_update ON public.payments;
DROP POLICY IF EXISTS admin_bypass_delete ON public.payments;
DROP POLICY IF EXISTS payments_admin_select ON public.payments;
DROP POLICY IF EXISTS payments_admin_insert ON public.payments;
DROP POLICY IF EXISTS payments_admin_update ON public.payments;
DROP POLICY IF EXISTS payments_admin_delete ON public.payments;
DROP POLICY IF EXISTS payments_user_read_own ON public.payments;
CREATE POLICY payments_user_read_own ON public.payments FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY payments_admin_select ON public.payments FOR SELECT TO authenticated USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id = payments.user_id AND subject.tenant_id = rpc_private.get_current_tenant_id())));
CREATE POLICY payments_admin_insert ON public.payments FOR INSERT TO authenticated WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id = payments.user_id AND subject.tenant_id = rpc_private.get_current_tenant_id())));
CREATE POLICY payments_admin_update ON public.payments FOR UPDATE TO authenticated USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id = payments.user_id AND subject.tenant_id = rpc_private.get_current_tenant_id()))) WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id = payments.user_id AND subject.tenant_id = rpc_private.get_current_tenant_id())));
CREATE POLICY payments_admin_delete ON public.payments FOR DELETE TO authenticated USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id = payments.user_id AND subject.tenant_id = rpc_private.get_current_tenant_id())));
DROP POLICY IF EXISTS admin_all_payment_transactions ON public.payment_transactions;
DROP POLICY IF EXISTS payment_transactions_admin_all ON public.payment_transactions;
DROP POLICY IF EXISTS payment_transactions_staff_read ON public.payment_transactions;
CREATE POLICY payment_transactions_admin_all ON public.payment_transactions FOR ALL TO authenticated USING (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id = payment_transactions.user_id AND subject.tenant_id = rpc_private.get_current_tenant_id()))) WITH CHECK (rpc_private.is_super_admin() OR (rpc_private.is_admin() AND EXISTS (SELECT 1 FROM public.profiles subject WHERE subject.id = payment_transactions.user_id AND subject.tenant_id = rpc_private.get_current_tenant_id())));
CREATE POLICY payment_transactions_staff_read ON public.payment_transactions FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.profiles caller JOIN public.profiles subject ON subject.id = payment_transactions.user_id WHERE caller.id = auth.uid() AND caller.role = 'staff' AND caller.tenant_id = rpc_private.get_current_tenant_id() AND subject.tenant_id = rpc_private.get_current_tenant_id()));
