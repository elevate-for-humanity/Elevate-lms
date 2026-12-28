-- course_lessons: record the PRODUCTION definition of the table.
--
-- Why this file exists (student-view audit, Dec 28, 2026): the founding
-- CREATE for course_lessons (20260402000006_canonical_curriculum.sql)
-- defines 16 columns. Production's table has 72. Roughly fifty tracked
-- migrations amend it, but several production columns (status,
-- is_published, content_json, video_url, duration_minutes) were added
-- out of band and only recorded by the August 2026 "contract"
-- reconciliations, and a set of production CHECK constraints, indexes,
-- policies, and triggers matches no repo attestation at all (see the
-- audit's AUTHORING-NOTES.md for the full disagreement list). This file
-- records the table exactly as production carries it today, so the repo
-- record and production stop disagreeing.
--
-- Source: live production schema read on 2026-12-28
-- (information_schema.columns, pg_constraint / pg_get_constraintdef,
-- pg_indexes, pg_policies, pg_class, pg_trigger). Integrity fingerprints
-- of the extraction, each run twice with identical results: columns
-- md5 beea011e415f2fdd2956e2dc81d2bb9a; constraints md5
-- b023ced59a3f028f0bb677f59d87cd65.
--
-- Safety: every statement is guarded -- CREATE TABLE IF NOT EXISTS,
-- constraint adds checked against pg_constraint, CREATE INDEX IF NOT
-- EXISTS, DROP POLICY / DROP TRIGGER IF EXISTS before each CREATE.
-- There are no destructive statements and no data movement. Against
-- production as it stands, each statement either skips or restates the
-- identical production definition, so applying this file changes
-- nothing there; on a fresh database it is the definition production
-- actually runs.
--
-- Notes on the recorded shape:
-- * lesson_type is declared text, exactly as production's
--   information_schema reads it, and its default keeps production's
--   expression 'lesson'::lesson_type verbatim. public.lesson_type is
--   the enum created by 20260402000006_canonical_curriculum.sql; the
--   founding CREATE used the enum as the column type, but production's
--   column is text with the cast preserved in the default.
-- * The three unique indexes (course_lessons_pkey,
--   uq_course_id_order_index_12, uq_course_id_slug_13) are created by
--   their constraints below and are not repeated as CREATE INDEX
--   statements. The index section therefore carries the remaining 17
--   of production's 20 indexes.
-- * Two policies (holder_lesson_enrollment_required,
--   paced_lesson_select) are recorded AS RESTRICTIVE: the Dec 28
--   extraction's policy query did not capture the permissive/restrictive
--   flag, and the migrations that created them
--   (20261118212718_assigned_educator_materials_read_and_holder_course_mapping.sql,
--   20261027202813_course_weekly_progressive_release.sql) created them
--   RESTRICTIVE. Every other policy is permissive, the default.
-- * The trigger functions themselves (private.guard_instructor_content,
--   public.track_lesson_version, and the rest) are recorded in their
--   own migrations and are out of scope here; only the trigger
--   definitions on this table are recorded.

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
-- 21 of production's 22 constraints are added here, each guarded).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_course_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_module_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.course_modules(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_compliance_profile_key_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_compliance_profile_key_fkey FOREIGN KEY (compliance_profile_key) REFERENCES public.compliance_profiles(key);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_media_asset_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_media_asset_id_fkey FOREIGN KEY (media_asset_id) REFERENCES public.media_assets(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_org_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.organizations(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_previous_version_fk') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_previous_version_fk FOREIGN KEY (previous_version_id) REFERENCES public.course_lesson_versions(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_published_by_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_published_by_fkey FOREIGN KEY (published_by) REFERENCES auth.users(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_required_skill_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_required_skill_id_fkey FOREIGN KEY (required_skill_id) REFERENCES public.apprentice_skills(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_rubric_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_rubric_id_fkey FOREIGN KEY (rubric_id) REFERENCES public.rubrics(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_video_job_id_fkey') THEN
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

-- Indexes (17 standalone; the 3 constraint-backed indexes are created
-- by the primary key and unique constraints above).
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

-- Row level security: enabled in production, not forced.
ALTER TABLE public.course_lessons ENABLE ROW LEVEL SECURITY;

-- Policies (13), restated verbatim from pg_policies.
DROP POLICY IF EXISTS course_lessons_admin_read ON public.course_lessons;
CREATE POLICY course_lessons_admin_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING (((SELECT auth.role()) = 'authenticated') AND (EXISTS (SELECT 1 FROM profiles p WHERE ((p.id = auth.uid()) AND (p.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'instructor'::text, 'staff'::text]))))));

DROP POLICY IF EXISTS course_lessons_authenticated_read ON public.course_lessons;
CREATE POLICY course_lessons_authenticated_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING (((SELECT auth.role()) = 'authenticated') AND (EXISTS (SELECT 1 FROM course_modules cm JOIN courses c ON c.id = cm.course_id WHERE (cm.id = course_lessons.module_id) AND (c.status = 'published') AND (c.is_active = true))));

DROP POLICY IF EXISTS course_lessons_instructor_read ON public.course_lessons;
CREATE POLICY course_lessons_instructor_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING ((EXISTS (SELECT 1 FROM profiles p JOIN program_instructors pi ON pi.profile_id = p.id WHERE ((p.id = (SELECT auth.uid())) AND (p.role = 'instructor') AND (pi.course_id = course_lessons.course_id)))));

DROP POLICY IF EXISTS course_lessons_org_read ON public.course_lessons;
CREATE POLICY course_lessons_org_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING (((org_id IS NULL) OR (org_id IN (SELECT organization_users.organization_id FROM organization_users WHERE ((organization_users.user_id = (SELECT auth.uid())) AND (organization_users.status = 'active'))))));

DROP POLICY IF EXISTS course_lessons_organization_authors ON public.course_lessons;
CREATE POLICY course_lessons_organization_authors ON public.course_lessons
  FOR ALL TO authenticated
  USING ((EXISTS (SELECT 1 FROM organization_users ou WHERE ((ou.user_id = (SELECT auth.uid())) AND (ou.organization_id = course_lessons.org_id) AND (ou.role = ANY (ARRAY['org_owner'::text, 'org_admin'::text, 'org_instructor'::text, 'org_editor'::text]))))))
  WITH CHECK ((EXISTS (SELECT 1 FROM organization_users ou WHERE ((ou.user_id = (SELECT auth.uid())) AND (ou.organization_id = course_lessons.org_id) AND (ou.role = ANY (ARRAY['org_owner'::text, 'org_admin'::text, 'org_instructor'::text, 'org_editor'::text]))))));

DROP POLICY IF EXISTS holder_lesson_enrollment_required ON public.course_lessons;
CREATE POLICY holder_lesson_enrollment_required ON public.course_lessons
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING ((rpc_private.assigned_educator_lesson_read(id) OR rpc_private.holder_program_lesson_read(id) OR (NOT (EXISTS (SELECT 1 FROM profiles WHERE ((profiles.id = (SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'))))) OR (EXISTS (SELECT 1 FROM course_enrollments e WHERE ((e.user_id = (SELECT auth.uid() AS uid)) AND (e.course_id = course_lessons.course_id) AND (e.status = ANY (ARRAY['active'::text, 'enrolled'::text, 'in_progress'::text, 'completed'::text])))))));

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

DROP POLICY IF EXISTS paced_lesson_select ON public.course_lessons;
CREATE POLICY paced_lesson_select ON public.course_lessons
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING ((rpc_private.assigned_educator_lesson_read(id) OR rpc_private.holder_program_lesson_read(id) OR rpc_private.paced_lesson_access((SELECT auth.uid()), id)));

DROP POLICY IF EXISTS progressive_lesson_enrolled_read ON public.course_lessons;
CREATE POLICY progressive_lesson_enrolled_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING ((is_published AND rpc_private.progressive_course_visible(course_lessons.course_id, (SELECT auth.uid()))));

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

-- Triggers (11), restated verbatim from pg_trigger.
DROP TRIGGER IF EXISTS guard_instructor_content ON public.course_lessons;
CREATE TRIGGER guard_instructor_content BEFORE INSERT OR UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION private.guard_instructor_content();

DROP TRIGGER IF EXISTS guard_lesson_locked_status ON public.course_lessons;
CREATE TRIGGER guard_lesson_locked_status BEFORE UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION guard_lesson_locked_status();

DROP TRIGGER IF EXISTS guard_lesson_locked_status_update ON public.course_lessons;
CREATE TRIGGER guard_lesson_locked_status_update BEFORE UPDATE OF title, content ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.guard_lesson_locked_status();

DROP TRIGGER IF EXISTS lesson_versioning ON public.course_lessons;
CREATE TRIGGER lesson_versioning BEFORE UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.track_lesson_version();

DROP TRIGGER IF EXISTS require_course_lesson_approval ON public.course_lessons;
CREATE TRIGGER require_course_lesson_approval BEFORE UPDATE OF status ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.require_lesson_approval();

DROP TRIGGER IF EXISTS set_course_lesson_order_index ON public.course_lessons;
CREATE TRIGGER set_course_lesson_order_index BEFORE INSERT ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.set_course_lesson_order_index();

DROP TRIGGER IF EXISTS trg_audit_admin_course_lesson_insert ON public.course_lessons;
CREATE TRIGGER trg_audit_admin_course_lesson_insert AFTER INSERT ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.audit_admin_action_insert();

DROP TRIGGER IF EXISTS trg_audit_admin_course_lesson_update ON public.course_lessons;
CREATE TRIGGER trg_audit_admin_course_lesson_update AFTER UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.audit_admin_action_update();

DROP TRIGGER IF EXISTS trg_course_lessons_updated_at ON public.course_lessons;
CREATE TRIGGER trg_course_lessons_updated_at BEFORE UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_guard_lesson_publish ON public.course_lessons;
CREATE TRIGGER trg_guard_lesson_publish BEFORE UPDATE OF status ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.guard_lesson_publish();

DROP TRIGGER IF EXISTS trg_video_generation ON public.course_lessons;
CREATE TRIGGER trg_video_generation BEFORE INSERT OR UPDATE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION public.trg_video_generation();
