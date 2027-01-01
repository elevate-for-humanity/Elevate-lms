BEGIN;

-- ---------------------------------------------------------------------------
-- PREREQUISITE OBJECT — public.lesson_type enum.
-- Source E1 (supabase/migrations/20260402000006_canonical_
-- curriculum.sql), value list verbatim; that file guards its CREATE
-- TYPE with a duplicate_object DO block, mirrored here. The production
-- course_lessons.lesson_type column is text whose default keeps the
-- expression 'lesson'::lesson_type (see P1's header), so the type must
-- exist before Part A' creates the table. QA does not hold it; this is
-- the one prerequisite object the package stages, and it is staged
-- from its own recorded definition — it is not part of P1's recorded
-- definition of course_lessons.
-- ---------------------------------------------------------------------------
DO $qa_enum$
BEGIN
  CREATE TYPE public.lesson_type AS ENUM ('lesson','quiz','checkpoint','lab','assignment','exam','certification');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END; $qa_enum$;

-- ===========================================================================
-- PART A' — public.course_lessons, FULL PRODUCTION FORM
-- Source P1: supabase/migrations/20261228160000_record_course_lessons_
-- production_definition.sql. The table, its constraints, indexes, RLS
-- flag, policies and triggers below are P1's recorded production
-- definition, restated with the guard adaptations flagged inline.
--
-- FK prerequisites in QA: public.courses, public.compliance_profiles,
-- public.organizations and auth.users are staged, so the foreign keys
-- to them land. public.course_modules, public.media_assets,
-- public.course_lesson_versions, public.video_jobs,
-- public.apprentice_skills and public.rubrics are NOT staged, so the
-- foreign keys to them are target-guarded below: skipped on this run,
-- landed automatically by a later run once a target exists.
-- The QA `lessons` table staged by the core stage is NOT touched.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.course_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL,
  module_id uuid NOT NULL,
  legacy_lesson_id uuid,
  slug text NOT NULL,
  title text NOT NULL,
  content text,
  lesson_type text NOT NULL DEFAULT 'lesson'::lesson_type,
  order_index integer NOT NULL,
  passing_score integer,
  quiz_questions jsonb,
  is_required boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  video_url text,
  activity_type text NOT NULL DEFAULT 'standard'::text,
  scenario_prompt text,
  key_terms text,
  status text NOT NULL DEFAULT 'draft'::text,
  is_published boolean NOT NULL DEFAULT false,
  partner_exam_code text,
  legacy_curriculum_id text,
  duration_minutes integer,
  video_config jsonb,
  activities jsonb,
  rendered_html text,
  generation_status text NOT NULL DEFAULT 'queued'::text,
  locked boolean NOT NULL DEFAULT false,
  ai_generated boolean NOT NULL DEFAULT false,
  approved boolean NOT NULL DEFAULT false,
  generator_prompt text,
  last_generated_at timestamptz,
  domain_key text,
  required_skill_id uuid,
  required_reps integer NOT NULL DEFAULT 1,
  requires_verification boolean NOT NULL DEFAULT true,
  learning_objectives jsonb,
  competency_checks jsonb,
  instructor_notes text,
  practical_required boolean NOT NULL DEFAULT false,
  unlock_rule text,
  required_artifacts text[] DEFAULT '{}'::text[],
  rubric_id uuid,
  script_text text,
  resources jsonb NOT NULL DEFAULT '[]'::jsonb,
  version integer NOT NULL DEFAULT 1,
  published_at timestamptz,
  published_by uuid,
  previous_version_id uuid,
  org_id uuid,
  media_asset_id uuid,
  script text,
  bullet_points jsonb DEFAULT '[]'::jsonb,
  duration_seconds integer,
  scene_data jsonb,
  video_status text NOT NULL DEFAULT 'pending'::text,
  video_job_id uuid,
  video_error text,
  video_generated_at timestamptz,
  hour_category text,
  evidence_type text,
  delivery_method text,
  requires_instructor_signoff boolean NOT NULL DEFAULT false,
  instructor_requirement jsonb,
  minimum_seat_time_minutes integer,
  fieldwork_eligible boolean NOT NULL DEFAULT false,
  compliance_profile_key text,
  content_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  media_origin text NOT NULL DEFAULT 'none'::text,
  media_quality_status text NOT NULL DEFAULT 'unverified'::text,
  media_quality_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  media_verified_at timestamptz
);

-- Constraints (the primary key is declared inline above; the remaining
-- 21 of production's 22 constraints are added here, each guarded on
-- pg_constraint exactly as in P1). [Adaptation: the six foreign keys
-- marked TARGET-GUARDED carry an additional to_regclass condition on
-- their target table, which QA does not hold today; the constraint
-- names and definitions are P1's, unchanged.]
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_course_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE;
  END IF;
  -- TARGET-GUARDED: public.course_modules is not staged in QA.
  IF to_regclass('public.course_modules') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_module_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.course_modules(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_compliance_profile_key_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_compliance_profile_key_fkey FOREIGN KEY (compliance_profile_key) REFERENCES public.compliance_profiles(key);
  END IF;
  -- TARGET-GUARDED: public.media_assets is not staged in QA.
  IF to_regclass('public.media_assets') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_media_asset_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_media_asset_id_fkey FOREIGN KEY (media_asset_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_org_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.organizations(id) ON DELETE SET NULL;
  END IF;
  -- TARGET-GUARDED: public.course_lesson_versions is not staged in QA.
  IF to_regclass('public.course_lesson_versions') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_previous_version_fk') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_previous_version_fk FOREIGN KEY (previous_version_id) REFERENCES public.course_lesson_versions(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_published_by_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_published_by_fkey FOREIGN KEY (published_by) REFERENCES auth.users(id);
  END IF;
  -- TARGET-GUARDED: public.apprentice_skills is not staged in QA.
  IF to_regclass('public.apprentice_skills') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_required_skill_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_required_skill_id_fkey FOREIGN KEY (required_skill_id) REFERENCES public.apprentice_skills(id) ON DELETE SET NULL;
  END IF;
  -- TARGET-GUARDED: public.rubrics is not staged in QA.
  IF to_regclass('public.rubrics') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_rubric_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_rubric_id_fkey FOREIGN KEY (rubric_id) REFERENCES public.rubrics(id) ON DELETE SET NULL;
  END IF;
  -- TARGET-GUARDED: public.video_jobs is not staged in QA.
  IF to_regclass('public.video_jobs') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_video_job_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_video_job_id_fkey FOREIGN KEY (video_job_id) REFERENCES public.video_jobs(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'uq_course_id_order_index_12') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT uq_course_id_order_index_12 UNIQUE (course_id, order_index);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'uq_course_id_slug_13') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT uq_course_id_slug_13 UNIQUE (course_id, slug);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_status_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'in_production'::text, 'published'::text, 'archived'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_editor_private') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_editor_private CHECK (((status <> 'in_production'::text) OR (is_published IS FALSE)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_delivery_method_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_delivery_method_check CHECK ((delivery_method = ANY (ARRAY['in_person'::text, 'virtual_live'::text, 'video'::text, 'reading'::text, 'interactive'::text, 'mixed'::text, 'practical'::text, 'app'::text, 'simulation'::text, 'video_only'::text, 'assessment'::text, 'classroom'::text, 'hybrid'::text, 'fieldwork'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_evidence_type_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_evidence_type_check CHECK ((evidence_type = ANY (ARRAY['skill'::text, 'task'::text, 'product'::text, 'portfolio'::text, 'assessment'::text, 'none'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_generation_status_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_generation_status_check CHECK ((generation_status = ANY (ARRAY['queued'::text, 'generating'::text, 'ready'::text, 'failed'::text, 'approved'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_hour_category_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_hour_category_check CHECK ((hour_category = ANY (ARRAY['instruction'::text, 'supervised_practice'::text, 'independent_practice'::text, 'assessment'::text, 'admin'::text, 'break'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_media_origin_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_media_origin_check CHECK ((media_origin = ANY (ARRAY['none'::text, 'upload'::text, 'video'::text, 'import'::text, 'ai_generated'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_media_quality_status_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_media_quality_status_check CHECK ((media_quality_status = ANY (ARRAY['unverified'::text, 'verified'::text, 'needs_review'::text, 'rejected'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_video_status_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_video_status_check CHECK ((video_status = ANY (ARRAY['pending'::text, 'queued'::text, 'rendering'::text, 'complete'::text, 'failed'::text, 'published'::text])));
  END IF;
END $$;

-- Indexes (17 standalone, verbatim from P1; the 3 constraint-backed
-- indexes — course_lessons_pkey, uq_course_id_order_index_12,
-- uq_course_id_slug_13 — are created by the primary key and unique
-- constraints above, exactly as P1 arranges them).
CREATE INDEX IF NOT EXISTS course_lessons_media_readiness_idx ON public.course_lessons USING btree (media_quality_status, media_origin) WHERE (media_origin = 'video'::text);
CREATE INDEX IF NOT EXISTS course_lessons_module_id_idx ON public.course_lessons USING btree (module_id);
CREATE INDEX IF NOT EXISTS course_lessons_module_id_order_idx ON public.course_lessons USING btree (module_id, order_index);
CREATE INDEX IF NOT EXISTS idx_course_lessons_compliance_profile ON public.course_lessons USING btree (compliance_profile_key);
CREATE INDEX IF NOT EXISTS idx_course_lessons_course_id ON public.course_lessons USING btree (course_id);
CREATE INDEX IF NOT EXISTS idx_course_lessons_domain_key ON public.course_lessons USING btree (domain_key) WHERE (domain_key IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_course_lessons_generation ON public.course_lessons USING btree (course_id, generation_status) WHERE (ai_generated IS TRUE);
CREATE INDEX IF NOT EXISTS idx_course_lessons_generation_status ON public.course_lessons USING btree (generation_status);
CREATE INDEX IF NOT EXISTS idx_course_lessons_hour_category ON public.course_lessons USING btree (hour_category) WHERE (hour_category IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_course_lessons_media_asset ON public.course_lessons USING btree (media_asset_id) WHERE (media_asset_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_course_lessons_org_id ON public.course_lessons USING btree (org_id);
CREATE INDEX IF NOT EXISTS idx_course_lessons_practical_required ON public.course_lessons USING btree (practical_required, course_id);
CREATE INDEX IF NOT EXISTS idx_course_lessons_required_skill ON public.course_lessons USING btree (required_skill_id) WHERE (required_skill_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_course_lessons_video_job ON public.course_lessons USING btree (video_job_id) WHERE (video_job_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_fk_course_lessons_47fcc65534b0 ON public.course_lessons USING btree (previous_version_id);
CREATE INDEX IF NOT EXISTS idx_fk_course_lessons_8d3e70b8cdc1 ON public.course_lessons USING btree (published_by);
CREATE INDEX IF NOT EXISTS idx_fk_course_lessons_ea101bb2c69f ON public.course_lessons USING btree (rubric_id);

-- Row level security: enabled in production, not forced (P1).
ALTER TABLE public.course_lessons ENABLE ROW LEVEL SECURITY;

-- Policies (13 in production, restated verbatim from P1's
-- pg_policies transcription). Six land on this run — their only
-- references are the auth helpers, public.profiles (staged) and
-- security_private.privileged_session_mfa_satisfied() (staged) — and
-- are stated plainly below. Seven are DEPENDENCY-GUARDED: each sits in
-- a DO block that runs P1's verbatim DROP + CREATE pair via EXECUTE
-- only when every function/table it references exists; the missing
-- dependency is named in the comment above each block and in
-- RESTAGE-NOTES.md. Guard-skipped today, they land automatically on a
-- later run once their dependencies are staged.
DROP POLICY IF EXISTS course_lessons_admin_read ON public.course_lessons;
CREATE POLICY course_lessons_admin_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING (((SELECT auth.role()) = 'authenticated') AND (EXISTS (SELECT 1 FROM profiles p WHERE ((p.id = auth.uid()) AND (p.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'instructor'::text, 'staff'::text]))))));

-- DEPENDENCY-GUARDED: reads public.course_modules — not staged in QA.
DO $qa_pol$
BEGIN
  IF to_regclass('public.course_modules') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS course_lessons_authenticated_read ON public.course_lessons';
    EXECUTE $qa_sql$
CREATE POLICY course_lessons_authenticated_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING (((SELECT auth.role()) = 'authenticated') AND (EXISTS (SELECT 1 FROM course_modules cm JOIN courses c ON c.id = cm.course_id WHERE (cm.id = course_lessons.module_id) AND (c.status = 'published') AND (c.is_active = true))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: reads public.program_instructors — not staged in QA.
DO $qa_pol$
BEGIN
  IF to_regclass('public.program_instructors') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS course_lessons_instructor_read ON public.course_lessons';
    EXECUTE $qa_sql$
CREATE POLICY course_lessons_instructor_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING ((EXISTS (SELECT 1 FROM profiles p JOIN program_instructors pi ON pi.profile_id = p.id WHERE ((p.id = (SELECT auth.uid())) AND (p.role = 'instructor') AND (pi.course_id = course_lessons.course_id)))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: reads public.organization_users — not staged in QA.
DO $qa_pol$
BEGIN
  IF to_regclass('public.organization_users') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS course_lessons_org_read ON public.course_lessons';
    EXECUTE $qa_sql$
CREATE POLICY course_lessons_org_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING (((org_id IS NULL) OR (org_id IN (SELECT organization_users.organization_id FROM organization_users WHERE ((organization_users.user_id = (SELECT auth.uid())) AND (organization_users.status = 'active'))))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: reads public.organization_users — not staged in QA.
DO $qa_pol$
BEGIN
  IF to_regclass('public.organization_users') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS course_lessons_organization_authors ON public.course_lessons';
    EXECUTE $qa_sql$
CREATE POLICY course_lessons_organization_authors ON public.course_lessons
  FOR ALL TO authenticated
  USING ((EXISTS (SELECT 1 FROM organization_users ou WHERE ((ou.user_id = (SELECT auth.uid())) AND (ou.organization_id = course_lessons.org_id) AND (ou.role = ANY (ARRAY['org_owner'::text, 'org_admin'::text, 'org_instructor'::text, 'org_editor'::text]))))))
  WITH CHECK ((EXISTS (SELECT 1 FROM organization_users ou WHERE ((ou.user_id = (SELECT auth.uid())) AND (ou.organization_id = course_lessons.org_id) AND (ou.role = ANY (ARRAY['org_owner'::text, 'org_admin'::text, 'org_instructor'::text, 'org_editor'::text]))))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.assigned_educator_lesson_read
-- and rpc_private.holder_program_lesson_read — neither is staged in
-- QA; the block also requires public.course_enrollments, which the
-- policy reads, so it lands only when all three exist.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'assigned_educator_lesson_read')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'holder_program_lesson_read')
     AND to_regclass('public.course_enrollments') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS holder_lesson_enrollment_required ON public.course_lessons';
    EXECUTE $qa_sql$
CREATE POLICY holder_lesson_enrollment_required ON public.course_lessons
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING ((rpc_private.assigned_educator_lesson_read(id) OR rpc_private.holder_program_lesson_read(id) OR (NOT (EXISTS (SELECT 1 FROM profiles WHERE ((profiles.id = (SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'))))) OR (EXISTS (SELECT 1 FROM course_enrollments e WHERE ((e.user_id = (SELECT auth.uid() AS uid)) AND (e.course_id = course_lessons.course_id) AND (e.status = ANY (ARRAY['active'::text, 'enrolled'::text, 'in_progress'::text, 'completed'::text])))))))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS holder_master_delete_denied ON public.course_lessons;
CREATE POLICY holder_master_delete_denied ON public.course_lessons
  FOR DELETE TO authenticated
  USING ((NOT (EXISTS (SELECT 1 FROM profiles WHERE ((profiles.id = (SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'))))));

DROP POLICY IF EXISTS holder_master_insert_denied ON public.course_lessons;
CREATE POLICY holder_master_insert_denied ON public.course_lessons
  FOR INSERT TO authenticated
  WITH CHECK ((NOT (EXISTS (SELECT 1 FROM profiles WHERE ((profiles.id = (SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'))))));

DROP POLICY IF EXISTS holder_master_update_denied ON public.course_lessons;
CREATE POLICY holder_master_update_denied ON public.course_lessons
  FOR UPDATE TO authenticated
  USING ((NOT (EXISTS (SELECT 1 FROM profiles WHERE ((profiles.id = (SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'))))));

-- DEPENDENCY-GUARDED: calls rpc_private.assigned_educator_lesson_read,
-- rpc_private.holder_program_lesson_read and
-- rpc_private.paced_lesson_access — none is staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'assigned_educator_lesson_read')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'holder_program_lesson_read')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'paced_lesson_access') THEN
    EXECUTE 'DROP POLICY IF EXISTS paced_lesson_select ON public.course_lessons';
    EXECUTE $qa_sql$
CREATE POLICY paced_lesson_select ON public.course_lessons
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING ((rpc_private.assigned_educator_lesson_read(id) OR rpc_private.holder_program_lesson_read(id) OR rpc_private.paced_lesson_access((SELECT auth.uid()), id)))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.progressive_course_visible —
-- not staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'progressive_course_visible') THEN
    EXECUTE 'DROP POLICY IF EXISTS progressive_lesson_enrolled_read ON public.course_lessons';
    EXECUTE $qa_sql$
CREATE POLICY progressive_lesson_enrolled_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING ((is_published AND rpc_private.progressive_course_visible(course_lessons.course_id, (SELECT auth.uid()))))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS require_privileged_aal2 ON public.course_lessons;
CREATE POLICY require_privileged_aal2 ON public.course_lessons
  FOR ALL TO authenticated
  USING (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied))
  WITH CHECK (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

DROP POLICY IF EXISTS service_role_all ON public.course_lessons;
CREATE POLICY service_role_all ON public.course_lessons
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- Triggers (11 in production, restated verbatim from P1's pg_trigger
-- transcription). ALL ELEVEN are DEPENDENCY-GUARDED: every trigger
-- function they name is unstaged in QA, so each DO block below runs
-- P1's verbatim DROP + CREATE pair via EXECUTE only when its function
-- exists in pg_proc. The missing function is named above each block
-- and in RESTAGE-NOTES.md. Guard-skipped today, they land
-- automatically on a later run once a function is staged.

-- DEPENDENCY-GUARDED: private.guard_instructor_content() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'guard_instructor_content') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS guard_instructor_content ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER guard_instructor_content BEFORE INSERT OR UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION private.guard_instructor_content()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: guard_lesson_locked_status() (recorded
-- unqualified in production; guarded here on the public-schema
-- function of that name) — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'guard_lesson_locked_status') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS guard_lesson_locked_status ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER guard_lesson_locked_status BEFORE UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION guard_lesson_locked_status()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.guard_lesson_locked_status() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'guard_lesson_locked_status') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS guard_lesson_locked_status_update ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER guard_lesson_locked_status_update BEFORE UPDATE OF title, content ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.guard_lesson_locked_status()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.track_lesson_version() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'track_lesson_version') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS lesson_versioning ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER lesson_versioning BEFORE UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.track_lesson_version()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.require_lesson_approval() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'require_lesson_approval') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS require_course_lesson_approval ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER require_course_lesson_approval BEFORE UPDATE OF status ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.require_lesson_approval()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.set_course_lesson_order_index() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'set_course_lesson_order_index') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS set_course_lesson_order_index ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER set_course_lesson_order_index BEFORE INSERT ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.set_course_lesson_order_index()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.audit_admin_action_insert() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'audit_admin_action_insert') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_audit_admin_course_lesson_insert ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER trg_audit_admin_course_lesson_insert AFTER INSERT ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.audit_admin_action_insert()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.audit_admin_action_update() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'audit_admin_action_update') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_audit_admin_course_lesson_update ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER trg_audit_admin_course_lesson_update AFTER UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.audit_admin_action_update()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.update_updated_at_column() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'update_updated_at_column') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_course_lessons_updated_at ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER trg_course_lessons_updated_at BEFORE UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.guard_lesson_publish() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'guard_lesson_publish') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_guard_lesson_publish ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER trg_guard_lesson_publish BEFORE UPDATE OF status ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.guard_lesson_publish()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.trg_video_generation() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'trg_video_generation') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_video_generation ON public.course_lessons';
    EXECUTE 'CREATE TRIGGER trg_video_generation BEFORE INSERT OR UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.trg_video_generation()';
  END IF;
END $qa_trg$;

-- Retained QA helpers and QA-scoped policies (Source S1, carried from
-- v1 Part A verbatim). The walk's course_lessons reads run through
-- these: production's own read policies for this table mostly
-- guard-skip today (above), so the QA pair below — service-role full
-- access and the enrolled-learner read through
-- private.can_access_course_lesson — is what the QA surface uses,
-- exactly as under v1.

-- S1 helper used by the QA course_lessons read policy below (verbatim).
CREATE OR REPLACE FUNCTION private.can_access_course_lesson(p_course_id uuid, p_lesson_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.course_lessons l
      WHERE l.id = p_lesson_id AND l.course_id = p_course_id AND l.is_published
    )
    AND EXISTS (
      SELECT 1 FROM public.program_enrollments pe
      JOIN public.courses c ON c.id = p_course_id
      WHERE COALESCE(pe.user_id, pe.student_id) = auth.uid()
        AND (pe.course_id = p_course_id OR pe.program_id = c.program_id)
        AND lower(COALESCE(pe.status, '')) IN ('active','enrolled','in_progress','confirmed')
        AND lower(COALESCE(pe.payment_status, '')) IN ('paid','paid_in_full')
        AND pe.approved_at IS NOT NULL
        AND pe.approved_by IS NOT NULL
        AND pe.access_granted_at IS NOT NULL
        AND lower(COALESCE(pe.access_status, '')) IN ('active','granted')
        AND pe.revoked_at IS NULL
        AND pe.cancelled_at IS NULL
        AND pe.suspended_at IS NULL
        AND pe.refunded_at IS NULL
    );
$function$;
REVOKE ALL ON FUNCTION private.can_access_course_lesson(uuid,uuid) FROM PUBLIC,anon;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_access_course_lesson(uuid,uuid) TO authenticated;

-- S1 lesson-access function (verbatim), retained from v1. Note:
-- production also has a public.can_access_lesson(uuid,uuid) with a
-- different body (educator / pacing based, latest tracked definition
-- in 20261118212718_assigned_educator_materials_read_and_holder_
-- course_mapping.sql, building on an rpc_private.can_access_lesson
-- that is deliberately NOT staged by this package — see the header's
-- exclusions). The S1 form is the QA definition; the production form
-- remains registered as a prerequisite in STAGING-NOTES.md (delta
-- D4), not silently substituted.
CREATE OR REPLACE FUNCTION public.can_access_lesson(p_user_id uuid, p_lesson_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $function$
  -- Browser callers can inspect only their own eligibility. Server-side
  -- service-role checks retain their explicit target, and table RLS still runs.
  SELECT CASE WHEN current_user = 'service_role'
    OR p_user_id = (SELECT auth.uid()) THEN EXISTS (
    SELECT 1
    FROM public.course_lessons l
    JOIN public.courses c ON c.id = l.course_id
    JOIN public.program_enrollments pe
      ON (pe.course_id = l.course_id OR pe.program_id = c.program_id)
    WHERE l.id = p_lesson_id
      AND l.is_published
      AND COALESCE(pe.user_id, pe.student_id) = p_user_id
      AND lower(COALESCE(pe.status, '')) IN ('active','enrolled','in_progress','confirmed')
      AND lower(COALESCE(pe.payment_status, '')) IN ('paid','paid_in_full')
      AND pe.approved_at IS NOT NULL
      AND pe.approved_by IS NOT NULL
      AND pe.access_granted_at IS NOT NULL
      AND lower(COALESCE(pe.access_status, '')) IN ('active','granted')
      AND pe.revoked_at IS NULL
      AND pe.cancelled_at IS NULL
      AND pe.suspended_at IS NULL
      AND pe.refunded_at IS NULL
  ) ELSE false END;
$function$;
REVOKE ALL ON FUNCTION public.can_access_lesson(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_access_lesson(uuid,uuid) TO authenticated,service_role;

DROP POLICY IF EXISTS qa_course_lessons_service ON public.course_lessons;
CREATE POLICY qa_course_lessons_service ON public.course_lessons
  FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS qa_course_lessons_enrolled_read ON public.course_lessons;
CREATE POLICY qa_course_lessons_enrolled_read ON public.course_lessons
  FOR SELECT TO authenticated USING (
    is_published AND private.can_access_course_lesson(course_id, id)
  );
-- QA access grants, carried from v1 Part A: the December 28
-- production read captured definitions, not table grants (the same
-- position AUTHORING-NOTES.md records for the function ACL), so the
-- grants the QA surface needs are the v1 pair, restated unchanged.
GRANT SELECT ON public.course_lessons TO authenticated;
GRANT ALL ON public.course_lessons TO service_role;

COMMIT;
