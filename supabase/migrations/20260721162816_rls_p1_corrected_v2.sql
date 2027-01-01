-- 20260721162816_rls_p1_corrected_v2: record of the migration applied to production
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

-- P1 MAJOR TABLES - Corrected column names

BEGIN;

-- AI Conversations - has user_id
DROP POLICY IF EXISTS "ai_conversations_user_select" ON ai_conversations;
CREATE POLICY "ai_conversations_user_select"
  ON ai_conversations FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "ai_conversations_user_insert" ON ai_conversations;
CREATE POLICY "ai_conversations_user_insert"
  ON ai_conversations FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "ai_conversations_user_update" ON ai_conversations;
CREATE POLICY "ai_conversations_user_update"
  ON ai_conversations FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "ai_conversations_user_delete" ON ai_conversations;
CREATE POLICY "ai_conversations_user_delete"
  ON ai_conversations FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

-- Instructor Profiles - links via curriculum_id
DROP POLICY IF EXISTS "instructor_profiles_all_admin" ON instructor_profiles;
CREATE POLICY "instructor_profiles_all_admin"
  ON instructor_profiles FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "instructor_profiles_select" ON instructor_profiles;
CREATE POLICY "instructor_profiles_select"
  ON instructor_profiles FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Curricula - only has status, NO created_by
DROP POLICY IF EXISTS "curricula_all_admin" ON curricula;
CREATE POLICY "curricula_all_admin"
  ON curricula FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "curricula_public_select" ON curricula;
CREATE POLICY "curricula_public_select"
  ON curricula FOR SELECT
  TO authenticated
  USING (status = 'published' OR is_admin() = true);

-- Curriculum Versions - has created_by (text)
DROP POLICY IF EXISTS "curriculum_versions_all_admin" ON curriculum_versions;
CREATE POLICY "curriculum_versions_all_admin"
  ON curriculum_versions FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "curriculum_versions_select" ON curriculum_versions;
CREATE POLICY "curriculum_versions_select"
  ON curriculum_versions FOR SELECT
  TO authenticated
  USING (
    is_admin() = true
    OR curriculum_id IN (
      SELECT id FROM public.curricula WHERE status = 'published'
    )
  );

-- Curriculum Licenses - has school_id
DROP POLICY IF EXISTS "curriculum_licenses_all_admin" ON curriculum_licenses;
CREATE POLICY "curriculum_licenses_all_admin"
  ON curriculum_licenses FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "curriculum_licenses_select" ON curriculum_licenses;
CREATE POLICY "curriculum_licenses_select"
  ON curriculum_licenses FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Course Module Settings - has course_id
DROP POLICY IF EXISTS "course_module_settings_all_admin" ON course_module_settings;
CREATE POLICY "course_module_settings_all_admin"
  ON course_module_settings FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "course_module_settings_select" ON course_module_settings;
CREATE POLICY "course_module_settings_select"
  ON course_module_settings FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Generated Assignments - has generated_lesson_id, lesson_id
DROP POLICY IF EXISTS "generated_assignments_all_admin" ON generated_assignments;
CREATE POLICY "generated_assignments_all_admin"
  ON generated_assignments FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "generated_assignments_select" ON generated_assignments;
CREATE POLICY "generated_assignments_select"
  ON generated_assignments FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Generated Modules - has generated_course_id, course_id
DROP POLICY IF EXISTS "generated_modules_all_admin" ON generated_modules;
CREATE POLICY "generated_modules_all_admin"
  ON generated_modules FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "generated_modules_select" ON generated_modules;
CREATE POLICY "generated_modules_select"
  ON generated_modules FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Generated Quizzes - has generated_lesson_id, lesson_id
DROP POLICY IF EXISTS "generated_quizzes_all_admin" ON generated_quizzes;
CREATE POLICY "generated_quizzes_all_admin"
  ON generated_quizzes FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "generated_quizzes_select" ON generated_quizzes;
CREATE POLICY "generated_quizzes_select"
  ON generated_quizzes FOR SELECT
  TO authenticated
  USING (is_admin() = true);

-- Generated Resources - has generated_course_id
DROP POLICY IF EXISTS "generated_resources_all_admin" ON generated_resources;
CREATE POLICY "generated_resources_all_admin"
  ON generated_resources FOR ALL
  TO authenticated
  USING (is_admin() = true);

DROP POLICY IF EXISTS "generated_resources_select" ON generated_resources;
CREATE POLICY "generated_resources_select"
  ON generated_resources FOR SELECT
  TO authenticated
  USING (is_admin() = true);

COMMIT;
