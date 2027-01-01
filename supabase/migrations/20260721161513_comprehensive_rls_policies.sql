-- 20260721161513_comprehensive_rls_policies: record of the migration applied to production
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

-- =============================================================================
-- COMPREHENSIVE RLS POLICIES - Elevate LMS
-- Fixes: 25 tables with RLS enabled but NO policies
-- =============================================================================

BEGIN;

-- =============================================================================
-- HELPER FUNCTIONS
-- =============================================================================

-- Function to check if user is admin
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
    AND role IN ('admin', 'super_admin', 'staff')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to check if user is super_admin
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid()
    AND role = 'super_admin'
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to get user's tenant_id
CREATE OR REPLACE FUNCTION public.get_user_tenant_id()
RETURNS UUID AS $$
BEGIN
  RETURN (
    SELECT tenant_id FROM public.profiles
    WHERE id = auth.uid()
    LIMIT 1
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- =============================================================================
-- P0 CRITICAL TABLES - Apprenticeship System
-- =============================================================================

-- Host Shops
DROP POLICY IF EXISTS "host_shops_all_admin" ON host_shops;
CREATE POLICY "host_shops_all_admin"
  ON host_shops FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "host_shops_owner_select" ON host_shops;
CREATE POLICY "host_shops_owner_select"
  ON host_shops FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid());

-- Host Shop Apprentices
DROP POLICY IF EXISTS "host_shop_apprentices_all_admin" ON host_shop_apprentices;
CREATE POLICY "host_shop_apprentices_all_admin"
  ON host_shop_apprentices FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "host_shop_apprentices_owner_select" ON host_shop_apprentices;
CREATE POLICY "host_shop_apprentices_owner_select"
  ON host_shop_apprentices FOR SELECT
  TO authenticated
  USING (
    host_shop_id IN (
      SELECT id FROM public.host_shops WHERE owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "host_shop_apprentices_apprentice_select" ON host_shop_apprentices;
CREATE POLICY "host_shop_apprentices_apprentice_select"
  ON host_shop_apprentices FOR SELECT
  TO authenticated
  USING (apprentice_id = auth.uid());

-- Apprentice Hours
DROP POLICY IF EXISTS "apprentice_hours_all_admin" ON apprentice_hours;
CREATE POLICY "apprentice_hours_all_admin"
  ON apprentice_hours FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "apprentice_hours_apprentice_access" ON apprentice_hours;
CREATE POLICY "apprentice_hours_apprentice_access"
  ON apprentice_hours FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.host_shop_apprentices hsp
      WHERE hsp.id = apprentice_hours.host_shop_apprentice_id
      AND hsp.apprentice_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "apprentice_hours_host_shop_access" ON apprentice_hours;
CREATE POLICY "apprentice_hours_host_shop_access"
  ON apprentice_hours FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.host_shop_apprentices hsp
      JOIN public.host_shops hs ON hs.id = hsp.host_shop_id
      WHERE hsp.id = apprentice_hours.host_shop_apprentice_id
      AND hs.owner_id = auth.uid()
    )
  );

-- Competency Signoffs
DROP POLICY IF EXISTS "competency_signoffs_all_admin" ON competency_signoffs;
CREATE POLICY "competency_signoffs_all_admin"
  ON competency_signoffs FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "competency_signoffs_access" ON competency_signoffs;
CREATE POLICY "competency_signoffs_access"
  ON competency_signoffs FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.host_shop_apprentices hsp
      JOIN public.host_shops hs ON hs.id = hsp.host_shop_id
      WHERE hsp.id = competency_signoffs.host_shop_apprentice_id
      AND (hs.owner_id = auth.uid() OR hsp.apprentice_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "competency_signoffs_insert" ON competency_signoffs;
CREATE POLICY "competency_signoffs_insert"
  ON competency_signoffs FOR INSERT
  TO authenticated
  WITH CHECK (is_admin() = true);

-- Host Shop Subscriptions
DROP POLICY IF EXISTS "host_shop_subscriptions_all_admin" ON host_shop_subscriptions;
CREATE POLICY "host_shop_subscriptions_all_admin"
  ON host_shop_subscriptions FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "host_shop_subscriptions_owner_access" ON host_shop_subscriptions;
CREATE POLICY "host_shop_subscriptions_owner_access"
  ON host_shop_subscriptions FOR ALL
  TO authenticated
  USING (
    host_shop_id IN (
      SELECT id FROM public.host_shops WHERE owner_id = auth.uid()
    )
  );

-- Host Shop Evaluations
DROP POLICY IF EXISTS "host_shop_evaluations_all_admin" ON host_shop_evaluations;
CREATE POLICY "host_shop_evaluations_all_admin"
  ON host_shop_evaluations FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "host_shop_evaluations_access" ON host_shop_evaluations;
CREATE POLICY "host_shop_evaluations_access"
  ON host_shop_evaluations FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.host_shop_apprentices hsp
      JOIN public.host_shops hs ON hs.id = hsp.host_shop_id
      WHERE hsp.id = host_shop_evaluations.host_shop_apprentice_id
      AND (hs.owner_id = auth.uid() OR hsp.apprentice_id = auth.uid())
    )
  );

COMMIT;
