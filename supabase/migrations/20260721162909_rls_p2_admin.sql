-- 20260721162909_rls_p2_admin: record of the migration applied to production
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

-- P2 ADMINISTRATIVE TABLES

BEGIN;

-- Schools - Admin only access
DROP POLICY IF EXISTS "schools_all_admin" ON schools;
CREATE POLICY "schools_all_admin"
  ON schools FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "schools_select" ON schools;
CREATE POLICY "schools_select"
  ON schools FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Individual Licenses - has user_id
DROP POLICY IF EXISTS "individual_licenses_all_admin" ON individual_licenses;
CREATE POLICY "individual_licenses_all_admin"
  ON individual_licenses FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "individual_licenses_user_select" ON individual_licenses;
CREATE POLICY "individual_licenses_user_select"
  ON individual_licenses FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- Trials - has user_id
DROP POLICY IF EXISTS "trials_all_admin" ON trials;
CREATE POLICY "trials_all_admin"
  ON trials FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "trials_user_select" ON trials;
CREATE POLICY "trials_user_select"
  ON trials FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "trials_user_insert" ON trials;
CREATE POLICY "trials_user_insert"
  ON trials FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

-- Focused Reviews - has user_id
DROP POLICY IF EXISTS "focused_reviews_all_admin" ON focused_reviews;
CREATE POLICY "focused_reviews_all_admin"
  ON focused_reviews FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "focused_reviews_user_select" ON focused_reviews;
CREATE POLICY "focused_reviews_user_select"
  ON focused_reviews FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "focused_reviews_user_insert" ON focused_reviews;
CREATE POLICY "focused_reviews_user_insert"
  ON focused_reviews FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "focused_reviews_user_update" ON focused_reviews;
CREATE POLICY "focused_reviews_user_update"
  ON focused_reviews FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Enterprise Licenses - Admin only (no user_id column)
DROP POLICY IF EXISTS "enterprise_licenses_all_admin" ON enterprise_licenses;
CREATE POLICY "enterprise_licenses_all_admin"
  ON enterprise_licenses FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "enterprise_licenses_select" ON enterprise_licenses;
CREATE POLICY "enterprise_licenses_select"
  ON enterprise_licenses FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Blueprint Monitors - Admin only (internal tracking table)
DROP POLICY IF EXISTS "blueprint_monitors_all_admin" ON blueprint_monitors;
CREATE POLICY "blueprint_monitors_all_admin"
  ON blueprint_monitors FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "blueprint_monitors_select" ON blueprint_monitors;
CREATE POLICY "blueprint_monitors_select"
  ON blueprint_monitors FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Course Factory Jobs - Admin only (internal job queue)
DROP POLICY IF EXISTS "course_factory_jobs_all_admin" ON course_factory_jobs;
CREATE POLICY "course_factory_jobs_all_admin"
  ON course_factory_jobs FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "course_factory_jobs_select" ON course_factory_jobs;
CREATE POLICY "course_factory_jobs_select"
  ON course_factory_jobs FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Course Publish Logs - Admin only (internal logging)
DROP POLICY IF EXISTS "course_publish_logs_all_admin" ON course_publish_logs;
CREATE POLICY "course_publish_logs_all_admin"
  ON course_publish_logs FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "course_publish_logs_select" ON course_publish_logs;
CREATE POLICY "course_publish_logs_select"
  ON course_publish_logs FOR SELECT
  TO authenticated
  USING (is_admin() = true);

COMMIT;
