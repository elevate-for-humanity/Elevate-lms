-- course_lessons: record the PRODUCTION definition of the table.
--
-- Why this file exists (student-view audit, Dec 28, 2026): the
-- founding CREATE for course_lessons
-- (20260402000006_canonical_curriculum.sql) defines 16 columns.
-- Production's table has 72. Roughly fifty tracked migrations amend
-- it, but several production columns (status, is_published,
-- content_json, video_url, duration_minutes) were added out of band
-- and only recorded by the August 2026 "contract" reconciliations,
-- and a set of production CHECK constraints, indexes, policies, and
-- triggers matches no repo attestation at all. This file records the
-- table exactly as production carries it today, so the repo record
-- and production stop disagreeing.
--
-- REPAIR (Dec 28, 2026, owner order -- fix it, do not leave it):
-- this record first landed as
-- 20261228160000_record_course_lessons_production_definition, but
-- version 20261228160000 is held by invicta_work_credit_packs (the
-- packs file landed first, commit e83511d0; the record file landed
-- 16 minutes later, commit b601e268) -- the production ledger's
-- version key and the reviewed set's per-version source map cannot
-- hold both. The record therefore re-lands under this free version,
-- 20261228160500, and the collided file is removed. The first
-- attempt's content was also not production's: beyond the columns,
-- its index definitions, several policy definitions and permissive
-- flags, and its entire trigger set disagreed with the live table
-- (among them: lesson_type is the lesson_type enum in production,
-- not text; holder_master_* and require_privileged_aal2 are
-- RESTRICTIVE; none of its 11 recorded trigger names exists on the
-- production table). Every section of this file was re-extracted
-- from live production; before application it was executed against
-- production inside a rolled-back transaction and the
-- in-transaction definitions diffed against production's -- zero
-- differences -- and production was read back unchanged after
-- application.
--
-- Notes on the recorded shape:
-- * The three constraint-backed indexes (course_lessons_pkey,
--   uq_course_id_order_index_12, uq_course_id_slug_13) are created
--   by their constraints below and are not repeated as CREATE INDEX
--   statements. The index section therefore carries the remaining
--   17 of production's 20 indexes.
-- * Six policies are RESTRICTIVE in production and are recorded
--   as such: holder_lesson_enrollment_required,
--   holder_master_delete_denied, holder_master_insert_denied,
--   holder_master_update_denied, paced_lesson_select, and
--   require_privileged_aal2. Every other policy is permissive.
-- * The trigger functions themselves are recorded in their own
--   migrations and are out of scope here; only the trigger
--   definitions on this table are recorded.
--
-- Source: live production schema read on 2026-12-28 via the
-- Management API (pg_attribute / pg_attrdef, pg_constraint /
-- pg_get_constraintdef, pg_index / pg_get_indexdef, pg_policy /
-- pg_get_expr, pg_trigger / pg_get_triggerdef, pg_class),
-- cross-checked against pg_policies. Integrity fingerprints
-- of the extraction (md5 of the canonical snapshot sections):
--   columns md5 d4ba7030d90fff67b2cccfd8f5af543f
--   constraints md5 11573287fafb48e0c31efc3e69cf215f
--   indexes md5 2c5de25549175cd7dd556079d131f50e
--   policies md5 b4d1a355ed69c363f42bded24fb02ab9
--   triggers md5 66e9402afbb43a85047701d790ae8d9a
--
-- Safety: every statement is guarded -- CREATE TABLE IF NOT
-- EXISTS, constraint adds checked against pg_constraint,
-- CREATE INDEX IF NOT EXISTS, DROP POLICY / DROP TRIGGER IF
-- EXISTS before each CREATE. There are no destructive
-- statements and no data movement. Against production as it
-- stands, each statement either skips or restates the
-- identical production definition, so applying this file
-- changes nothing there; on a fresh database it is the
-- definition production actually runs.
--
-- Recorded census: 72 columns, 22 constraints
-- (primary key inline), 20 indexes (17 standalone;
-- the rest back the primary key / unique constraints), 13
-- policies, 11 triggers. RLS enabled: true, forced: false.

CREATE TABLE IF NOT EXISTS public.course_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL,
  module_id uuid NOT NULL,
  legacy_lesson_id uuid,
  slug text NOT NULL,
  title text NOT NULL,
  content jsonb,
  lesson_type lesson_type DEFAULT 'lesson'::lesson_type NOT NULL,
  order_index integer NOT NULL,
  passing_score integer,
  quiz_questions jsonb,
  is_required boolean DEFAULT true NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  video_url text,
  activity_type text DEFAULT 'standard'::text NOT NULL,
  scenario_prompt text,
  key_terms jsonb,
  status text DEFAULT 'draft'::text NOT NULL,
  is_published boolean DEFAULT false NOT NULL,
  partner_exam_code text,
  legacy_curriculum_id uuid,
  duration_minutes integer,
  video_config jsonb,
  activities jsonb,
  rendered_html text,
  generation_status text DEFAULT 'queued'::text NOT NULL,
  locked boolean DEFAULT false NOT NULL,
  ai_generated boolean DEFAULT false NOT NULL,
  approved boolean DEFAULT false NOT NULL,
  generator_prompt text,
  last_generated_at timestamptz,
  domain_key text,
  required_skill_id uuid,
  required_reps integer DEFAULT 1 NOT NULL,
  requires_verification boolean DEFAULT true NOT NULL,
  learning_objectives jsonb,
  competency_checks jsonb,
  instructor_notes text,
  practical_required boolean DEFAULT false NOT NULL,
  unlock_rule jsonb,
  required_artifacts text[] DEFAULT '{}'::text[],
  rubric_id uuid,
  script_text text,
  resources jsonb DEFAULT '[]'::jsonb NOT NULL,
  version integer DEFAULT 1 NOT NULL,
  published_at timestamptz,
  published_by uuid,
  previous_version_id uuid,
  org_id uuid,
  media_asset_id uuid,
  script text,
  bullet_points jsonb DEFAULT '[]'::jsonb,
  duration_seconds integer,
  scene_data jsonb,
  video_status text DEFAULT 'pending'::text NOT NULL,
  video_job_id uuid,
  video_error text,
  video_generated_at timestamptz,
  hour_category text,
  evidence_type text,
  delivery_method text,
  requires_instructor_signoff boolean DEFAULT false NOT NULL,
  instructor_requirement jsonb,
  minimum_seat_time_minutes integer,
  fieldwork_eligible boolean DEFAULT false NOT NULL,
  compliance_profile_key text,
  content_json jsonb DEFAULT '{}'::jsonb NOT NULL,
  media_origin text DEFAULT 'none'::text NOT NULL,
  media_quality_status text DEFAULT 'unverified'::text NOT NULL,
  media_quality_evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
  media_verified_at timestamptz
);

-- Constraints (the primary key is declared inline above; the remaining
-- 21 of production's 22 constraints are added here, each guarded).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_compliance_profile_key_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_compliance_profile_key_fkey FOREIGN KEY (compliance_profile_key) REFERENCES compliance_profiles(key);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_course_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_course_id_fkey FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_delivery_method_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_delivery_method_check CHECK ((delivery_method = ANY (ARRAY['online_async'::text, 'online_live'::text, 'in_person'::text, 'hybrid'::text, 'field_based'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_editor_private') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_editor_private CHECK (((status <> 'in_production'::text) OR (is_published IS FALSE)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_evidence_type_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_evidence_type_check CHECK ((evidence_type = ANY (ARRAY['quiz'::text, 'upload'::text, 'video'::text, 'audio'::text, 'checklist'::text, 'observation'::text, 'attestation'::text, 'exam'::text, 'reflection'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_generation_status_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_generation_status_check CHECK ((generation_status = ANY (ARRAY['queued'::text, 'draft'::text, 'generating'::text, 'structure_seeded'::text, 'content_pending'::text, 'content_hydrated'::text, 'assessment_ready'::text, 'generated'::text, 'verification_ready'::text, 'certificate_ready'::text, 'approved'::text, 'complete'::text, 'completed'::text, 'failed_retryable'::text, 'published'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_hour_category_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_hour_category_check CHECK ((hour_category = ANY (ARRAY['didactic'::text, 'practical'::text, 'clinical'::text, 'fieldwork'::text, 'observation'::text, 'supervision'::text, 'self_study'::text, 'exam'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_media_asset_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_media_asset_id_fkey FOREIGN KEY (media_asset_id) REFERENCES media_assets(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_media_origin_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_media_origin_check CHECK ((media_origin = ANY (ARRAY['none'::text, 'external_reference'::text, 'generated'::text, 'uploaded'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_media_quality_status_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_media_quality_status_check CHECK ((media_quality_status = ANY (ARRAY['unverified'::text, 'pending'::text, 'approved'::text, 'rejected'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_module_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_module_id_fkey FOREIGN KEY (module_id) REFERENCES course_modules(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_org_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_org_id_fkey FOREIGN KEY (org_id) REFERENCES organizations(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_previous_version_fk') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_previous_version_fk FOREIGN KEY (previous_version_id) REFERENCES course_lesson_versions(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_published_by_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_published_by_fkey FOREIGN KEY (published_by) REFERENCES auth.users(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_required_skill_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_required_skill_id_fkey FOREIGN KEY (required_skill_id) REFERENCES apprentice_skills(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_rubric_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_rubric_id_fkey FOREIGN KEY (rubric_id) REFERENCES rubrics(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_status_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'in_production'::text, 'published'::text, 'archived'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_video_job_id_fkey') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_video_job_id_fkey FOREIGN KEY (video_job_id) REFERENCES video_jobs(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'course_lessons_video_status_check') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_video_status_check CHECK ((video_status = ANY (ARRAY['pending'::text, 'queued'::text, 'rendering'::text, 'complete'::text, 'failed'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'uq_course_id_order_index_12') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT uq_course_id_order_index_12 UNIQUE (course_id, order_index);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.course_lessons'::regclass AND conname = 'uq_course_id_slug_13') THEN
    ALTER TABLE public.course_lessons ADD CONSTRAINT uq_course_id_slug_13 UNIQUE (course_id, slug);
  END IF;
END $$;

-- Indexes (17 standalone; the constraint-backed indexes are created
-- by the primary key and unique constraints above).
CREATE INDEX IF NOT EXISTS course_lessons_media_readiness_idx ON public.course_lessons USING btree (course_id, media_origin, media_quality_status);
CREATE INDEX IF NOT EXISTS course_lessons_module_id_idx ON public.course_lessons USING btree (module_id);
CREATE UNIQUE INDEX IF NOT EXISTS course_lessons_module_id_order_idx ON public.course_lessons USING btree (module_id, order_index);
CREATE INDEX IF NOT EXISTS idx_course_lessons_compliance_profile ON public.course_lessons USING btree (compliance_profile_key) WHERE (compliance_profile_key IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_course_lessons_course_id ON public.course_lessons USING btree (course_id);
CREATE INDEX IF NOT EXISTS idx_course_lessons_domain_key ON public.course_lessons USING btree (domain_key) WHERE (domain_key IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_course_lessons_generation ON public.course_lessons USING btree (course_id, generation_status, locked, approved);
CREATE INDEX IF NOT EXISTS idx_course_lessons_generation_status ON public.course_lessons USING btree (generation_status) WHERE (generation_status <> 'published'::text);
CREATE INDEX IF NOT EXISTS idx_course_lessons_hour_category ON public.course_lessons USING btree (hour_category) WHERE (hour_category IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_course_lessons_media_asset ON public.course_lessons USING btree (media_asset_id) WHERE (media_asset_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_course_lessons_org_id ON public.course_lessons USING btree (org_id);
CREATE INDEX IF NOT EXISTS idx_course_lessons_practical_required ON public.course_lessons USING btree (practical_required) WHERE (practical_required = true);
CREATE INDEX IF NOT EXISTS idx_course_lessons_required_skill ON public.course_lessons USING btree (required_skill_id) WHERE (required_skill_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_course_lessons_video_job ON public.course_lessons USING btree (video_job_id) WHERE (video_job_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_fk_course_lessons_47fcc65534b0 ON public.course_lessons USING btree (previous_version_id);
CREATE INDEX IF NOT EXISTS idx_fk_course_lessons_8d3e70b8cdc1 ON public.course_lessons USING btree (published_by);
CREATE INDEX IF NOT EXISTS idx_fk_course_lessons_ea101bb2c69f ON public.course_lessons USING btree (rubric_id);

-- Row level security: enabled in production, not forced.
ALTER TABLE public.course_lessons ENABLE ROW LEVEL SECURITY;

-- Policies (13), restated verbatim from pg_policy / pg_get_expr.
DROP POLICY IF EXISTS course_lessons_admin_read ON public.course_lessons;
CREATE POLICY course_lessons_admin_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING (((( SELECT auth.role() AS role) = 'authenticated'::text) AND (EXISTS ( SELECT 1 FROM profiles p WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'instructor'::text, 'staff'::text])))))));

DROP POLICY IF EXISTS course_lessons_authenticated_read ON public.course_lessons;
CREATE POLICY course_lessons_authenticated_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING (((( SELECT auth.role() AS role) = 'authenticated'::text) AND (EXISTS ( SELECT 1 FROM (course_modules cm JOIN courses c ON ((c.id = cm.course_id))) WHERE ((cm.id = course_lessons.module_id) AND (c.status = 'published'::course_status) AND (c.is_active = true))))));

DROP POLICY IF EXISTS course_lessons_instructor_read ON public.course_lessons;
CREATE POLICY course_lessons_instructor_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING ((EXISTS ( SELECT 1 FROM ((profiles p JOIN program_instructors pi ON ((pi.instructor_id = p.id))) JOIN courses c ON ((c.program_id = pi.program_id))) WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.role = 'instructor'::text) AND (c.id = course_lessons.course_id)))));

DROP POLICY IF EXISTS course_lessons_org_read ON public.course_lessons;
CREATE POLICY course_lessons_org_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING (((org_id IS NULL) OR (org_id IN ( SELECT organization_users.organization_id FROM organization_users WHERE ((organization_users.user_id = ( SELECT auth.uid() AS uid)) AND (organization_users.status = 'active'::text))))));

DROP POLICY IF EXISTS course_lessons_organization_authors ON public.course_lessons;
CREATE POLICY course_lessons_organization_authors ON public.course_lessons
  FOR ALL TO authenticated
  USING ((EXISTS ( SELECT 1 FROM organization_users ou WHERE ((ou.organization_id = course_lessons.org_id) AND (ou.user_id = ( SELECT auth.uid() AS uid)) AND (ou.status = 'active'::text) AND (ou.role = ANY (ARRAY['org_owner'::text, 'org_admin'::text]))))))
  WITH CHECK ((EXISTS ( SELECT 1 FROM organization_users ou WHERE ((ou.organization_id = course_lessons.org_id) AND (ou.user_id = ( SELECT auth.uid() AS uid)) AND (ou.status = 'active'::text) AND (ou.role = ANY (ARRAY['org_owner'::text, 'org_admin'::text]))))));

DROP POLICY IF EXISTS holder_lesson_enrollment_required ON public.course_lessons;
CREATE POLICY holder_lesson_enrollment_required ON public.course_lessons
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING ((rpc_private.assigned_educator_lesson_read(id) OR rpc_private.holder_program_lesson_read(id) OR (NOT (EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'::text))))) OR (EXISTS ( SELECT 1 FROM course_enrollments e WHERE ((e.student_id = ( SELECT auth.uid() AS uid)) AND (e.course_id = course_lessons.course_id) AND (e.status = ANY (ARRAY['active'::text, 'enrolled'::text, 'in_progress'::text, 'completed'::text])))))));

DROP POLICY IF EXISTS holder_master_delete_denied ON public.course_lessons;
CREATE POLICY holder_master_delete_denied ON public.course_lessons
  AS RESTRICTIVE
  FOR DELETE TO authenticated
  USING ((NOT (EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'::text))))));

DROP POLICY IF EXISTS holder_master_insert_denied ON public.course_lessons;
CREATE POLICY holder_master_insert_denied ON public.course_lessons
  AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK ((NOT (EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'::text))))));

DROP POLICY IF EXISTS holder_master_update_denied ON public.course_lessons;
CREATE POLICY holder_master_update_denied ON public.course_lessons
  AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING ((NOT (EXISTS ( SELECT 1 FROM profiles WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = 'program_holder'::text))))));

DROP POLICY IF EXISTS paced_lesson_select ON public.course_lessons;
CREATE POLICY paced_lesson_select ON public.course_lessons
  AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING ((rpc_private.assigned_educator_lesson_read(id) OR rpc_private.holder_program_lesson_read(id) OR rpc_private.paced_lesson_access(( SELECT auth.uid() AS uid), id)));

DROP POLICY IF EXISTS progressive_lesson_enrolled_read ON public.course_lessons;
CREATE POLICY progressive_lesson_enrolled_read ON public.course_lessons
  FOR SELECT TO authenticated
  USING ((is_published AND rpc_private.progressive_course_visible(( SELECT auth.uid() AS uid), course_id)));

DROP POLICY IF EXISTS require_privileged_aal2 ON public.course_lessons;
CREATE POLICY require_privileged_aal2 ON public.course_lessons
  AS RESTRICTIVE
  FOR ALL TO authenticated
  USING (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied))
  WITH CHECK (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

DROP POLICY IF EXISTS service_role_all ON public.course_lessons;
CREATE POLICY service_role_all ON public.course_lessons
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- Triggers (11), restated verbatim from pg_get_triggerdef.
DROP TRIGGER IF EXISTS enforce_unified_lesson_completion_trigger ON public.course_lessons;
CREATE TRIGGER enforce_unified_lesson_completion_trigger BEFORE INSERT OR UPDATE OF generation_status, video_url, video_status, media_origin, media_quality_status, media_quality_evidence, video_job_id ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION enforce_unified_lesson_completion();

DROP TRIGGER IF EXISTS protect_manufacturing_simulation_keys ON public.course_lessons;
CREATE TRIGGER protect_manufacturing_simulation_keys BEFORE INSERT OR UPDATE OF content_json, content, course_id ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION rpc_private.protect_manufacturing_simulation_keys();

DROP TRIGGER IF EXISTS sync_lesson_learning_objects_trigger ON public.course_lessons;
CREATE TRIGGER sync_lesson_learning_objects_trigger AFTER INSERT OR UPDATE OF content_json, course_id ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION sync_lesson_learning_objects();

DROP TRIGGER IF EXISTS trg_attach_credential_lesson_primary_media_job ON public.course_lessons;
CREATE TRIGGER trg_attach_credential_lesson_primary_media_job AFTER INSERT ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION attach_credential_lesson_primary_media_job();

DROP TRIGGER IF EXISTS trg_course_lessons_invalidate_review_insert_delete ON public.course_lessons;
CREATE TRIGGER trg_course_lessons_invalidate_review_insert_delete AFTER INSERT OR DELETE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION invalidate_course_review_from_authoring_change();

DROP TRIGGER IF EXISTS trg_course_lessons_invalidate_review_update ON public.course_lessons;
CREATE TRIGGER trg_course_lessons_invalidate_review_update AFTER UPDATE OF title, lesson_type, content, content_json, rendered_html, quiz_questions, passing_score, activities, duration_minutes, video_url, video_config, learning_objectives, competency_checks, instructor_notes, practical_required, required_artifacts, unlock_rule, partner_exam_code, domain_key, hour_category, evidence_type, delivery_method, requires_instructor_signoff, instructor_requirement, minimum_seat_time_minutes, fieldwork_eligible, is_required, compliance_profile_key, script_text, script, bullet_points, scene_data ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION invalidate_course_review_from_authoring_change();

DROP TRIGGER IF EXISTS trg_course_lessons_sync_authoring_metrics_insert_delete ON public.course_lessons;
CREATE TRIGGER trg_course_lessons_sync_authoring_metrics_insert_delete AFTER INSERT OR DELETE ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION sync_course_authoring_metrics();

DROP TRIGGER IF EXISTS trg_course_lessons_sync_authoring_metrics_update ON public.course_lessons;
CREATE TRIGGER trg_course_lessons_sync_authoring_metrics_update AFTER UPDATE OF duration_minutes, module_id, is_required, generation_status ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION sync_course_authoring_metrics();

DROP TRIGGER IF EXISTS trg_enforce_credential_lesson_media_completion ON public.course_lessons;
CREATE TRIGGER trg_enforce_credential_lesson_media_completion BEFORE UPDATE OF generation_status, approved, is_published, status, video_status, media_quality_status, video_url ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION enforce_credential_lesson_media_completion();

DROP TRIGGER IF EXISTS trg_sync_course_lesson_experience_assets ON public.course_lessons;
CREATE TRIGGER trg_sync_course_lesson_experience_assets BEFORE INSERT OR UPDATE OF content, content_json ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION sync_course_lesson_experience_assets();

DROP TRIGGER IF EXISTS workbook_editor_lesson_state ON public.course_lessons;
CREATE TRIGGER workbook_editor_lesson_state BEFORE INSERT OR UPDATE OF status, is_published ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION private.workbook_editor_lesson_state();
