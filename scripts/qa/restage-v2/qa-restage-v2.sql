-- ============================================================================
-- QA RESTAGE PACKAGE v2 — Bookkeeping student flow
-- Target: isolated QA Supabase project ONLY
--         (elevate-lms-qa, project ref isdgjcdabhxxozarmxta)
-- Derived: December 28, 2026. Schema/metadata only. Nothing in this file
-- was invented: every table, function, policy and constraint below is
-- copied verbatim from a named source file, with the small idempotency
-- and guard adaptations listed in the header and flagged inline.
--
-- WHAT CHANGED FROM v1 (qa-workbook-staging.sql): v1 staged
-- public.course_lessons and public.lesson_progress in the repo's
-- QA-contract form (Source S1) because no production definition existed
-- in the repo. The production definitions have since been read live
-- (December 28, 2026) and recorded as tracked migrations (Sources P1
-- and P2 below). This package RETIRES the S1 stand-ins for those two
-- tables: Part A' stages course_lessons in full production form and
-- Part B' stages lesson_progress in full production form, both taken
-- from P1/P2. Parts B–E (the workbook system) are carried over from v1
-- VERBATIM — the S1 references inside their comments now denote the
-- retained QA helpers in Part A' where they concern lesson access, and
-- digital_workbook_sections.lesson_id still references
-- public.course_lessons(id), now the Part A' table.
--
-- GUARD PHILOSOPHY — land what QA can hold today, guard-skip the rest
-- BY NAME, never alter a production definition to fit:
--   * Objects whose dependencies are staged in QA are created in full
--     production form.
--   * Foreign keys to tables QA does not hold are added only when the
--     target exists (to_regclass guard inside the constraint block):
--     skipped today, they land automatically if the target is ever
--     staged. The constraint name and definition are never changed.
--   * Production policies and triggers are created only when every
--     function (pg_proc guard) and table (to_regclass guard) they
--     reference exists. Each guard-skipped policy/trigger is listed by
--     name, with its missing dependency, in RESTAGE-NOTES.md.
--   * The two QA-scoped course_lessons policies and the QA
--     lesson_progress service policy from v1 are kept, because the
--     walk's reads depend on them and production's own read policies
--     for these tables mostly guard-skip today.
--
-- SCOPE — what this package stages:
--   * public.course_lessons in full production form (P1): 72 columns,
--     primary key, both UNIQUE constraints, all 9 CHECK constraints,
--     all 20 indexes, RLS enabled (not forced). Of the 10 foreign
--     keys, the 4 whose targets are staged land now; 6 are
--     target-guarded (see Part A'). Of the 13 production policies, 6
--     land now and 7 are dependency-guarded; of the 11 production
--     triggers, all 11 are dependency-guarded (their functions are
--     not staged in QA).
--   * public.lesson_progress in full production form (P2): 21
--     columns, all 7 constraints (every FK target is staged, so all
--     land), all 11 indexes, RLS enabled AND FORCED. Of the 20
--     production policies, 9 land now and 11 are dependency-guarded;
--     all 10 production triggers are dependency-guarded.
--   * Retained QA helpers from v1 Part A (Source S1):
--     private.can_access_course_lesson, public.can_access_lesson (QA
--     form — see its lineage note in Part A'), and the qa_* policies.
--   * public.digital_workbooks, public.digital_workbook_sections,
--     public.digital_workbook_responses, in current production form.
--   * rpc_private.workbook_program_access, rpc_private.workbook_admin_read,
--     public.can_edit_digital_workbook, public.save_digital_workbook_section.
--   * RLS enablement, grants and policies for the workbook tables.
--   * The Bookkeeping self-check constraint swap and guard trigger, and
--     the responses -> sections foreign-key re-assertion.
--   * Prerequisite object: the public.lesson_type enum, staged
--     verbatim from its own repo definition (Source E1), because the
--     production course_lessons default casts to it and QA does not
--     hold it. It is a prerequisite, not part of P1's recorded
--     definition of the table.
--
-- DELIBERATELY NOT INCLUDED:
--   * The store tables (public.products, public.user_entitlements,
--     public.store_orders) and rpc_private.can_access_lesson(uuid,uuid):
--     their production-definition migrations now exist on main
--     (20261228180000_record_store_tables_production_definition.sql,
--     20261228190000_record_can_access_lesson_function.sql), but the
--     Bookkeeping walk does not exercise them. Staging them in QA is
--     a separate later pass; see RESTAGE-NOTES.md.
--   * Production trigger and policy helper functions for
--     course_lessons / lesson_progress (the rpc_private tenant/admin
--     helpers, the pacing/educator readers, and the ten + eleven
--     trigger functions): not staged. The guard pattern in Parts A'
--     and B' leaves the door open — stage a helper and its dependent
--     policies/triggers land on the next run of this package.
--   * Instructor / program-holder branches of the workbook access
--     helpers, store-purchase workbook access, and the workbook
--     editor-release machinery: as in v1, see STAGING-NOTES.md,
--     "Production-delta register" and "Excluded items".
--   * No production data, no rows, no seeds, no INSERT/UPDATE of
--     content. (Data statements inside source migrations are omitted
--     on purpose, exactly as in v1.)
--   * The storage-bucket guard and pdf path backfill from M3
--     (storage prerequisite + data). Only its column is staged.
--
-- SOURCES, IN THE ORDER APPLIED (full registers in STAGING-NOTES.md,
-- AUTHORING-NOTES.md and RESTAGE-NOTES.md):
--   E1  supabase/migrations/20260402000006_canonical_curriculum.sql
--       (public.lesson_type enum only — prerequisite object)
--   P1  supabase/migrations/20261228160000_record_course_lessons_production_definition.sql
--       (Part A': course_lessons table, constraints, indexes, RLS,
--       policies, triggers — production form)
--   P2  supabase/migrations/20261228170000_record_lesson_progress_production_definition.sql
--       (Part B': lesson_progress table, constraints, indexes, RLS,
--       policies, triggers — production form)
--   S1  scripts/qa/qa-portal-e2e-schema-contract.sql
--       (retained QA helpers and qa_* policies in Parts A' and B')
--   M1  supabase/migrations/20261028003222_digital_workbook_account_saves.sql
--   M2  supabase/migrations/20261028022303_store_workbook_purchase_access.sql
--   M3  supabase/migrations/20261028031137_workbook_original_pdf_delivery.sql
--   M4  supabase/migrations/20261028213902_workbook_course_companion_access.sql
--       (superseded policy form only — see Part D note; not replayed)
--   M5  supabase/migrations/20261203101851_active_workbook_sections_independent_of_lesson_release.sql
--   M6  supabase/migrations/20261210040500_allow_bookkeeping_workbook_self_check.sql
--   M7  supabase/migrations/20261210040600_validate_bookkeeping_workbook_self_check.sql
--       (post-commit step, kept commented at the end of this file)
--   M8  supabase/migrations/20261214122000_workbook_editor_release.sql
--       (course_lessons status CHECK only — now subsumed by P1, whose
--       constraint block carries the same course_lessons_status_check;
--       kept in the register because Parts B–E are carried verbatim)
--   M9  supabase/migrations/20261220130000_workbook_responses_section_fk.sql
--   Function lineage for the workbook helpers is unchanged from v1;
--   see the Part C comments and STAGING-NOTES.md.
--
-- IDEMPOTENCY / GUARD ADAPTATIONS (flagged inline wherever they occur):
--   * "CREATE TABLE" replayed as "CREATE TABLE IF NOT EXISTS" (P1/P2
--     already use this form; M1 adapted as in v1).
--   * "CREATE INDEX" replayed as "CREATE INDEX IF NOT EXISTS"
--     (P1/P2 and M1 already/adapted as in v1).
--   * "CREATE FUNCTION" replayed as "CREATE OR REPLACE FUNCTION".
--   * Every CREATE POLICY is preceded by "DROP POLICY IF EXISTS" for
--     the same policy name (P1/P2 and M2 onward do this in source).
--   * Every CREATE TRIGGER is preceded by "DROP TRIGGER IF EXISTS"
--     (P1/P2 do this in source).
--   * P1/P2 constraint adds are pg_constraint-guarded in source; in
--     Part A' the six foreign keys whose targets QA lacks carry an
--     ADDITIONAL to_regclass target guard, and in Parts A'/B' the
--     dependency-guarded policies and triggers sit inside DO blocks
--     whose pg_proc / to_regclass guards decide whether the verbatim
--     DROP + CREATE pair runs via EXECUTE. No column, constraint body,
--     function body, policy expression or grant was altered by these
--     adaptations.
--   * The M6 constraint swap and trigger keep v1's adaptations.
--
-- RUN TWICE RULE: after applying, run the readback queries in
-- RESTAGE-NOTES.md ("Readback expectations") twice and compare the
-- outputs; they must be identical, and the counts and policy lists
-- must match the expectations recorded there.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- GUARD — abort unless this database is the isolated QA project.
-- Mirrors the identity pattern in scripts/qa/establish-isolated-qa-project-
-- identity.sql and S1, strengthened to require that the identity table
-- holds exactly one row and that the row is the QA ref. Production has no
-- private.qa_environment_identity table at all, so this package cannot
-- apply there: to_regclass returns NULL and the guard raises before any
-- object is created.
-- ---------------------------------------------------------------------------
DO $qa_guard$
BEGIN
  IF to_regclass('private.qa_environment_identity') IS NULL THEN
    RAISE EXCEPTION 'QA_ENVIRONMENT_IDENTITY_TABLE_MISSING — refusing to stage the workbook package outside the isolated QA project';
  END IF;
  IF (SELECT count(*) FROM private.qa_environment_identity) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM private.qa_environment_identity
       WHERE project_ref = 'isdgjcdabhxxozarmxta'
     ) THEN
    RAISE EXCEPTION 'QA_ENVIRONMENT_IDENTITY_MISMATCH — isolated QA project identity (elevate-lms-qa / isdgjcdabhxxozarmxta) is not established';
  END IF;
END; $qa_guard$;

-- Schemas used below. In QA these already exist (created by
-- scripts/qa/bootstrap-core-read-policies-20261119.sql and
-- scripts/qa/bootstrap-profile-read-policies-20261119.sql, which use these
-- exact statements); the statements are kept so the package is explicit
-- about its schema prerequisites and stays a no-op where they exist.
CREATE SCHEMA IF NOT EXISTS rpc_private;
CREATE SCHEMA IF NOT EXISTS security_private;
CREATE SCHEMA IF NOT EXISTS private;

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

-- ===========================================================================
-- PART B' — public.lesson_progress, FULL PRODUCTION FORM
-- Source P2: supabase/migrations/20261228170000_record_lesson_progress_
-- production_definition.sql. The table, its constraints, indexes, RLS
-- flags, policies and triggers below are P2's recorded production
-- definition, restated with the guard adaptations flagged inline.
--
-- Every foreign-key target — public.program_enrollments,
-- public.programs, public.tenants, public.profiles — is staged in QA,
-- so all seven constraints land unconditionally (pg_constraint
-- guards only, exactly as in P2). Production's column ordinals have
-- gaps (no columns at positions 16 and 21 — columns dropped in the
-- table's history); the CREATE below lists the surviving 21 columns
-- in production ordinal order, as P2 records them.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.lesson_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  lesson_id uuid NOT NULL,
  course_id uuid NOT NULL,
  completed boolean DEFAULT false,
  completed_at timestamptz,
  time_spent_seconds integer DEFAULT 0,
  last_position_seconds integer DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  enrollment_id uuid NOT NULL,
  tenant_id uuid,
  course_slug text,
  progress_percent integer DEFAULT 0,
  last_position text,
  engagement_verified boolean DEFAULT false,
  engagement_verified_by uuid,
  engagement_verified_at timestamptz,
  program_id uuid,
  last_watched timestamptz,
  progress_seconds numeric
);

-- Constraints (the primary key is declared inline above; the remaining
-- 6 of production's 7 constraints are added here, each guarded,
-- verbatim from P2).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_enrollment_fk') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_enrollment_fk FOREIGN KEY (enrollment_id) REFERENCES public.program_enrollments(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_program_id_fkey') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.programs(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_tenant_id_fkey') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_user_id_fkey') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_user_id_lesson_id_key') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_user_id_lesson_id_key UNIQUE (user_id, lesson_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lesson_progress'::regclass AND conname = 'lesson_progress_tenant_id_not_null') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_tenant_id_not_null CHECK ((tenant_id IS NOT NULL));
  END IF;
END $$;

-- Indexes (10 standalone, verbatim from P2; the primary key index is
-- created by the inline primary key above).
CREATE INDEX IF NOT EXISTS idx_lesson_progress_course_id ON public.lesson_progress USING btree (course_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_lesson_id ON public.lesson_progress USING btree (lesson_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_progress_percent ON public.lesson_progress USING btree (progress_percent);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_completed ON public.lesson_progress USING btree (user_id, completed);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_course ON public.lesson_progress USING btree (user_id, course_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_id ON public.lesson_progress USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_lesson_progress_user_lesson ON public.lesson_progress USING btree (user_id, lesson_id);
CREATE INDEX IF NOT EXISTS idx_progress_course_created ON public.lesson_progress USING btree (course_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_progress_course_engaged ON public.lesson_progress USING btree (course_id, engagement_verified) WHERE (engagement_verified IS TRUE);
CREATE INDEX IF NOT EXISTS idx_progress_user_status ON public.lesson_progress USING btree (user_id, completed, created_at DESC);

-- Row level security: enabled and FORCED in production (P2).
ALTER TABLE public.lesson_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_progress FORCE ROW LEVEL SECURITY;

-- Policies (20 in production, restated verbatim from P2's pg_policies
-- transcription). Nine land on this run — they reference only
-- auth.uid() or the staged
-- security_private.privileged_session_mfa_satisfied() — and are stated
-- plainly below. Eleven are DEPENDENCY-GUARDED on the rpc_private
-- tenant/admin helpers, is_instructor(), or the apprentice tables,
-- none of which is staged in QA; each DO block names its missing
-- dependency and runs P2's verbatim DROP + CREATE pair via EXECUTE
-- only when the guard passes. Guard-skipped today, they land
-- automatically on a later run once their dependencies are staged.
DROP POLICY IF EXISTS "Users can insert own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users can insert own lesson progress" ON public.lesson_progress
  FOR INSERT TO public
  WITH CHECK (((SELECT auth.uid()) = user_id));

DROP POLICY IF EXISTS "Users can update own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users can update own lesson progress" ON public.lesson_progress
  FOR UPDATE TO public
  USING (((SELECT auth.uid()) = user_id));

DROP POLICY IF EXISTS "Users can view own lesson progress" ON public.lesson_progress;
CREATE POLICY "Users can view own lesson progress" ON public.lesson_progress
  FOR SELECT TO public
  USING (((SELECT auth.uid()) = user_id));

-- DEPENDENCY-GUARDED: calls rpc_private.is_super_admin(),
-- rpc_private.is_admin() and rpc_private.get_current_tenant_id() —
-- none is staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_super_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_admin_delete ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_admin_delete ON public.lesson_progress
  FOR DELETE TO authenticated
  USING ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: same three rpc_private helpers — not staged.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_super_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_admin_insert ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_admin_insert ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls is_instructor() (unqualified in
-- production's policy text; guarded here on the public-schema
-- function of that name) — not staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'is_instructor') THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_admin_read ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_admin_read ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (is_instructor())
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: same three rpc_private helpers — not staged.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_super_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_admin_update ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_admin_update ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))))
  WITH CHECK ((rpc_private.is_super_admin() OR (rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id()))))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS lesson_progress_own ON public.lesson_progress;
CREATE POLICY lesson_progress_own ON public.lesson_progress
  FOR ALL TO authenticated
  USING ((user_id = auth.uid()))
  WITH CHECK ((user_id = auth.uid()));

-- DEPENDENCY-GUARDED: calls rpc_private.get_current_tenant_id() and
-- reads public.apprentice_placements and public.apprentices — none is
-- staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id')
     AND to_regclass('public.apprentice_placements') IS NOT NULL
     AND to_regclass('public.apprentices') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS lesson_progress_partner_read ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lesson_progress_partner_read ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (((tenant_id = rpc_private.get_current_tenant_id()) AND (EXISTS (SELECT 1 FROM ((apprentice_placements ap JOIN apprentices a ON (a.id = ap.apprentice_id)) JOIN profiles p ON (p.id = a.user_id)) WHERE ((p.id = (SELECT auth.uid())) AND (ap.tenant_id = lesson_progress.tenant_id) AND (ap.status = ANY (ARRAY['active'::text, 'interviewing'::text, 'offered'::text, 'placed'::text, 'hired'::text]))))))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.is_admin() and
-- rpc_private.get_current_tenant_id() — neither is staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_admin')
     AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lp_admin_select ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lp_admin_select ON public.lesson_progress
  FOR SELECT TO authenticated
  USING ((rpc_private.is_admin() AND (tenant_id = rpc_private.get_current_tenant_id())))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS lp_owner_delete ON public.lesson_progress;
CREATE POLICY lp_owner_delete ON public.lesson_progress
  FOR DELETE TO authenticated
  USING ((user_id = (SELECT auth.uid())));

-- DEPENDENCY-GUARDED: its WITH CHECK calls
-- rpc_private.get_current_tenant_id() — not staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lp_owner_insert ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lp_owner_insert ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK (((user_id = (SELECT auth.uid())) AND (tenant_id = rpc_private.get_current_tenant_id())))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS lp_owner_select ON public.lesson_progress;
CREATE POLICY lp_owner_select ON public.lesson_progress
  FOR SELECT TO authenticated
  USING ((user_id = (SELECT auth.uid())));

-- DEPENDENCY-GUARDED: its WITH CHECK calls
-- rpc_private.get_current_tenant_id() — not staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'get_current_tenant_id') THEN
    EXECUTE 'DROP POLICY IF EXISTS lp_owner_update ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lp_owner_update ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING ((user_id = (SELECT auth.uid())))
  WITH CHECK (((user_id = (SELECT auth.uid())) AND (tenant_id = rpc_private.get_current_tenant_id())))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.is_super_admin() — not staged.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'is_super_admin') THEN
    EXECUTE 'DROP POLICY IF EXISTS lp_super_admin_select ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY lp_super_admin_select ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (rpc_private.is_super_admin())
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.paced_lesson_access() — not
-- staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'paced_lesson_access') THEN
    EXECUTE 'DROP POLICY IF EXISTS paced_progress_insert ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY paced_progress_insert ON public.lesson_progress
  AS RESTRICTIVE
  FOR INSERT TO authenticated
  WITH CHECK (rpc_private.paced_lesson_access((SELECT auth.uid()), lesson_id))
$qa_sql$;
  END IF;
END $qa_pol$;

-- DEPENDENCY-GUARDED: calls rpc_private.paced_lesson_access() — not
-- staged in QA.
DO $qa_pol$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'rpc_private' AND p.proname = 'paced_lesson_access') THEN
    EXECUTE 'DROP POLICY IF EXISTS paced_progress_update ON public.lesson_progress';
    EXECUTE $qa_sql$
CREATE POLICY paced_progress_update ON public.lesson_progress
  AS RESTRICTIVE
  FOR UPDATE TO authenticated
  USING (rpc_private.paced_lesson_access((SELECT auth.uid()), lesson_id))
  WITH CHECK (rpc_private.paced_lesson_access((SELECT auth.uid()), lesson_id))
$qa_sql$;
  END IF;
END $qa_pol$;

DROP POLICY IF EXISTS require_privileged_aal2 ON public.lesson_progress;
CREATE POLICY require_privileged_aal2 ON public.lesson_progress
  FOR ALL TO authenticated
  USING (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied))
  WITH CHECK (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

DROP POLICY IF EXISTS students_update_own_progress ON public.lesson_progress;
CREATE POLICY students_update_own_progress ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING ((user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS students_write_own_progress ON public.lesson_progress;
CREATE POLICY students_write_own_progress ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK ((user_id = (SELECT auth.uid())));

-- Triggers (10 in production, restated verbatim from P2's pg_trigger
-- transcription). ALL TEN are DEPENDENCY-GUARDED: every trigger
-- function they name is unstaged in QA, so each DO block below runs
-- P2's verbatim DROP + CREATE pair via EXECUTE only when its function
-- exists in pg_proc. The missing function is named above each block
-- and in RESTAGE-NOTES.md. Guard-skipped today, they land
-- automatically on a later run once a function is staged.

-- DEPENDENCY-GUARDED: public.guard_paced_completion() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'guard_paced_completion') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS guard_paced_completion ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER guard_paced_completion BEFORE INSERT OR UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.guard_paced_completion()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.protect_tenant_id() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'protect_tenant_id') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS protect_tenant_id ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER protect_tenant_id BEFORE UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.protect_tenant_id()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.set_tenant_id_on_insert() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'set_tenant_id_on_insert') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS set_tenant_id_on_insert ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER set_tenant_id_on_insert BEFORE INSERT ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.set_tenant_id_on_insert()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.audit_admin_action_update() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'audit_admin_action_update') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_audit_admin_lesson_progress_override ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_audit_admin_lesson_progress_override AFTER UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.audit_admin_action_update()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.auto_populate_tenant_id() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'auto_populate_tenant_id') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_auto_tenant_lesson_progress ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_auto_tenant_lesson_progress BEFORE INSERT ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.auto_populate_tenant_id()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.enforce_progressive_completion() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'enforce_progressive_completion') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_enforce_progressive_completion ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_enforce_progressive_completion BEFORE UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.enforce_progressive_completion()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.on_lesson_complete() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'on_lesson_complete') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_lesson_complete_unlock ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_lesson_complete_unlock AFTER UPDATE OF completed ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.on_lesson_complete()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.maybe_issue_certificate() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'maybe_issue_certificate') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_maybe_issue_certificate_after_lesson_progress ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_maybe_issue_certificate_after_lesson_progress AFTER INSERT OR UPDATE OF completed ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.maybe_issue_certificate()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.sync_enrollment_progress() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'sync_enrollment_progress') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_sync_enrollment_progress ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_sync_enrollment_progress AFTER INSERT OR UPDATE OF progress_percent ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.sync_enrollment_progress()';
  END IF;
END $qa_trg$;

-- DEPENDENCY-GUARDED: public.validate_lesson_progress() — not staged.
DO $qa_trg$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'validate_lesson_progress') THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_validate_lesson_progress ON public.lesson_progress';
    EXECUTE 'CREATE TRIGGER trg_validate_lesson_progress BEFORE INSERT ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION public.validate_lesson_progress()';
  END IF;
END $qa_trg$;

-- QA-scoped service policy (Source S1, carried from v1 Part A
-- verbatim): the walk's server-side progress reads/writes run through
-- the service role, and production's own service-side policies for
-- this table are among the dependency-guarded set above. (v1 also
-- carried a qa_lesson_progress_owner SELECT policy; it is NOT
-- restated here because production's own owner policies —
-- lesson_progress_own, lp_owner_select and the "Users can … own
-- lesson progress" set — land on this run and cover that read.)
DROP POLICY IF EXISTS qa_lesson_progress_service ON public.lesson_progress;
CREATE POLICY qa_lesson_progress_service ON public.lesson_progress FOR ALL TO service_role USING (true) WITH CHECK (true);
-- QA access grants, carried from v1 Part A (see the note in Part A'):
-- the December 28 production read captured definitions, not grants.
GRANT SELECT ON public.lesson_progress TO authenticated;
GRANT ALL ON public.lesson_progress TO service_role;

-- ===========================================================================
-- PART B — Workbook tables
-- Source M1: supabase/migrations/20261028003222_digital_workbook_
-- account_saves.sql (founding migration, verbatim apart from the flagged
-- IF NOT EXISTS adaptations). One column arrives later, from M3.
--
-- FK prerequisites, already staged in QA: public.programs (M1:
-- digital_workbooks.program_id), public.course_lessons (Part A; M1:
-- digital_workbook_sections.lesson_id), auth.users (M1:
-- digital_workbook_responses.user_id).
-- ===========================================================================

-- Digital workbooks are program resources, separate from graded LMS assessments.
-- Saving a response never awards attendance, hours, a signature or course credit.
-- [Adaptation: IF NOT EXISTS added to CREATE TABLE / CREATE INDEX.]
CREATE TABLE IF NOT EXISTS public.digital_workbooks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 slug text NOT NULL UNIQUE,
 title text NOT NULL,
 program_id uuid NOT NULL REFERENCES public.programs(id),
 cover_image text NOT NULL,
 source_library_id text NOT NULL,
 is_active boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS digital_workbooks_program_idx ON public.digital_workbooks(program_id);
CREATE TABLE IF NOT EXISTS public.digital_workbook_sections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workbook_id uuid NOT NULL REFERENCES public.digital_workbooks(id),
 section_number integer NOT NULL CHECK(section_number>0),
 title text NOT NULL,
 unit text NOT NULL,
 pdf_page integer NOT NULL,
 prompts jsonb NOT NULL CHECK(jsonb_typeof(prompts)='array' AND jsonb_array_length(prompts)=3),
 lesson_id uuid REFERENCES public.course_lessons(id),
 UNIQUE(workbook_id,section_number)
);
CREATE INDEX IF NOT EXISTS digital_workbook_sections_lesson_idx ON public.digital_workbook_sections(lesson_id);
CREATE TABLE IF NOT EXISTS public.digital_workbook_responses (
 user_id uuid NOT NULL REFERENCES auth.users(id),
 section_id uuid NOT NULL REFERENCES public.digital_workbook_sections(id),
 answers jsonb NOT NULL DEFAULT '{}',
 reviewed boolean NOT NULL DEFAULT false,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,section_id),
 CHECK(jsonb_typeof(answers)='object' AND octet_length(answers::text)<=60000
   AND answers - ARRAY['notes','practice1','practice2','practice3','nextGoal'] = '{}'::jsonb
   AND jsonb_path_query_array(answers,'$.* ? (@.type() != "string")')='[]'::jsonb)
);
CREATE INDEX IF NOT EXISTS digital_workbook_responses_section_idx ON public.digital_workbook_responses(section_id);

-- Source M3 (supabase/migrations/20261028031137_workbook_original_pdf_
-- delivery.sql), column statement verbatim. The same migration's
-- storage-bucket guard and pdf_storage_path backfill are NOT staged:
-- the guard is a storage prerequisite and the backfill is data.
ALTER TABLE public.digital_workbooks ADD COLUMN IF NOT EXISTS pdf_storage_path text;

-- ===========================================================================
-- PART C — Access helpers and the save RPC
-- ===========================================================================

-- rpc_private.workbook_program_access — M1 form (verbatim apart from
-- CREATE OR REPLACE), the enrollment branch.
-- LINEAGE / DELTA: production later extended this function twice —
-- 20261118212718 added an instructor branch, 20261212070000 added a
-- program-holder branch, and 20261214130000 restated the enrollment
-- identity predicate with OR semantics (that final body is reproduced in
-- STAGING-NOTES.md's prerequisite register). The current production body
-- cannot be created in QA today: it calls
-- rpc_private.assigned_educator_course_read(uuid) and
-- rpc_private.holder_program_workbook_read(uuid), whose bodies read
-- tables that are not staged in QA (see header). The M1 enrollment form
-- below is exactly what the Bookkeeping student flow exercises: an
-- enrolled learner reading and saving their own workbook. Stage the
-- current production body only after the prerequisite tables and helper
-- functions listed in STAGING-NOTES.md are staged.
CREATE OR REPLACE FUNCTION rpc_private.workbook_program_access(p_program uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.program_enrollments e
  WHERE coalesce(e.user_id,e.student_id)=(SELECT auth.uid()) AND e.program_id=p_program
  AND e.revoked_at IS NULL AND e.status IN ('active','enrolled','in_progress','confirmed','completed'))
$$;

-- rpc_private.workbook_admin_read — M1 form (verbatim apart from
-- CREATE OR REPLACE); never amended in any later migration.
-- Dependency: security_private.privileged_session_mfa_satisfied() —
-- already present in QA (created by
-- scripts/qa/bootstrap-core-read-policies-20261119.sql).
CREATE OR REPLACE FUNCTION rpc_private.workbook_admin_read() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT security_private.privileged_session_mfa_satisfied() AND EXISTS(
  SELECT 1 FROM public.profiles p WHERE p.id=(SELECT auth.uid()) AND p.role IN ('admin','super_admin'))
$$;
REVOKE ALL ON FUNCTION rpc_private.workbook_program_access(uuid),rpc_private.workbook_admin_read() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION rpc_private.workbook_program_access(uuid),rpc_private.workbook_admin_read() TO authenticated,service_role;

-- public.can_edit_digital_workbook — S1 form (verbatim), the QA
-- definition of the workbook write gate.
-- LINEAGE / DELTA: production defines this function in M2
-- (20261028022303), restates it in 20261210151333 and again in
-- 20261214130000 (OR identity predicates). Every production form calls
-- rpc_private.workbook_purchase_access(uuid), which reads
-- public.products, public.user_entitlements and public.store_orders —
-- none staged in QA — so no production form can be created in QA today.
-- The S1 form below checks the same enrollment conditions the QA
-- contract's policies use and is the gate the QA workbook policies in
-- Part D were written against. Stage the 20261214130000 production body
-- (reproduced in STAGING-NOTES.md) only after the store tables and
-- rpc_private.workbook_purchase_access are staged.
CREATE OR REPLACE FUNCTION public.can_edit_digital_workbook(p_workbook_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
AS $function$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.digital_workbooks w
    JOIN public.program_enrollments pe ON pe.program_id=w.program_id
    WHERE w.id=p_workbook_id AND COALESCE(pe.user_id,pe.student_id)=auth.uid()
      AND lower(COALESCE(pe.status,'')) IN ('active','enrolled','in_progress','confirmed')
      AND lower(COALESCE(pe.payment_status,'')) IN ('paid','paid_in_full')
      AND pe.approved_at IS NOT NULL
      AND pe.approved_by IS NOT NULL
      AND pe.access_granted_at IS NOT NULL
      AND lower(COALESCE(pe.access_status,'')) IN ('active','granted')
      AND pe.revoked_at IS NULL
      AND pe.cancelled_at IS NULL
      AND pe.suspended_at IS NULL
      AND pe.refunded_at IS NULL
  );
$function$;
REVOKE ALL ON FUNCTION public.can_edit_digital_workbook(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_edit_digital_workbook(uuid) TO authenticated;

-- public.save_digital_workbook_section — M1 form (verbatim apart from
-- CREATE OR REPLACE). Never amended by any later migration (repo-wide
-- search: the founding migration is the only migration that defines it);
-- the S1 copy carries the identical body.
-- Optimistic locking prevents a second device/tab overwriting newer answers.
CREATE OR REPLACE FUNCTION public.save_digital_workbook_section(
 p_section_id uuid,p_answers jsonb,p_reviewed boolean,p_expected_version integer
) RETURNS SETOF public.digital_workbook_responses
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE='42501'; END IF;
 IF p_expected_version<0 OR p_expected_version IS NULL THEN RAISE EXCEPTION 'INVALID_VERSION' USING ERRCODE='22023'; END IF;
 IF p_expected_version=0 THEN
  RETURN QUERY INSERT INTO public.digital_workbook_responses(user_id,section_id,answers,reviewed)
   VALUES(auth.uid(),p_section_id,p_answers,p_reviewed)
   ON CONFLICT(user_id,section_id) DO NOTHING RETURNING *;
 ELSE
  RETURN QUERY UPDATE public.digital_workbook_responses SET answers=p_answers,reviewed=p_reviewed,
   version=version+1,updated_at=now()
   WHERE user_id=auth.uid() AND section_id=p_section_id AND version=p_expected_version RETURNING *;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'WORKBOOK_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.save_digital_workbook_section(uuid,jsonb,boolean,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_digital_workbook_section(uuid,jsonb,boolean,integer) TO authenticated;

-- ===========================================================================
-- PART D — RLS, grants and policies for the workbook tables
-- RLS enablement and table grants: M1, verbatim.
-- Policies: each policy is staged in its final form that can be created
-- against the staged helpers; the amendment chain for each is noted.
-- [Adaptation: every CREATE POLICY is preceded by DROP POLICY IF EXISTS,
-- the pattern M2 onward uses in source; M1 creates its policies bare.]
-- ===========================================================================

ALTER TABLE public.digital_workbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.digital_workbook_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.digital_workbook_responses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.digital_workbooks,public.digital_workbook_sections,public.digital_workbook_responses FROM anon,authenticated;
GRANT SELECT ON public.digital_workbooks,public.digital_workbook_sections TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.digital_workbook_responses TO authenticated;
GRANT ALL ON public.digital_workbooks,public.digital_workbook_sections,public.digital_workbook_responses TO service_role;

-- workbook_assigned_read — M1 form (verbatim).
-- DELTA: M2 (20261028022303) widened this policy with
-- "OR rpc_private.workbook_purchase_access(id)". That call cannot be
-- created in QA (store tables not staged — see Part C), so the M1 form
-- is staged and the M2 widening is registered as a prerequisite in
-- STAGING-NOTES.md.
DROP POLICY IF EXISTS workbook_assigned_read ON public.digital_workbooks;
CREATE POLICY workbook_assigned_read ON public.digital_workbooks FOR SELECT TO authenticated
 USING(is_active AND (rpc_private.workbook_program_access(program_id) OR (SELECT rpc_private.workbook_admin_read())));

-- workbook_section_assigned_read — FINAL production form.
-- Chain: M1 created it with a paced-lesson gate
-- (rpc_private.paced_lesson_access — not staged in QA and not needed by
-- the final form); M4 (20261028213902) restated it around
-- rpc_private.workbook_lesson_published; M5
-- (20261203101851_active_workbook_sections_independent_of_lesson_
-- release.sql) replaced the USING clause outright with the form below,
-- which is the current production definition (verbatim, including its
-- policy comment). Parent-workbook RLS (workbook_assigned_read) remains
-- the enrollment/purchase/admin gate for the workbook itself.
DROP POLICY IF EXISTS workbook_section_assigned_read ON public.digital_workbook_sections;
CREATE POLICY workbook_section_assigned_read ON public.digital_workbook_sections FOR SELECT TO authenticated
 USING(EXISTS(SELECT 1 FROM public.digital_workbooks w WHERE w.id=workbook_id));
COMMENT ON POLICY workbook_section_assigned_read ON public.digital_workbook_sections IS
'Full sections of an authorized active workbook; parent workbook RLS remains authoritative. Linked lesson publication, playback and credit are independent.';

-- workbook_response_owner_read — M1 form (verbatim); never amended.
DROP POLICY IF EXISTS workbook_response_owner_read ON public.digital_workbook_responses;
CREATE POLICY workbook_response_owner_read ON public.digital_workbook_responses FOR SELECT TO authenticated
 USING(user_id=(SELECT auth.uid()));

-- workbook_response_owner_insert / workbook_response_owner_update —
-- FINAL production forms, from M2 (verbatim). M1's forms checked
-- rpc_private.workbook_program_access through a section join; M2 restated
-- both around public.can_edit_digital_workbook, and no later migration
-- amended them. They run against the can_edit_digital_workbook staged in
-- Part C (S1 form — see its lineage note).
DROP POLICY IF EXISTS workbook_response_owner_insert ON public.digital_workbook_responses;
CREATE POLICY workbook_response_owner_insert ON public.digital_workbook_responses FOR INSERT TO authenticated
 WITH CHECK(user_id=(SELECT auth.uid()) AND public.can_edit_digital_workbook((
  SELECT s.workbook_id FROM public.digital_workbook_sections s WHERE s.id=section_id)));
DROP POLICY IF EXISTS workbook_response_owner_update ON public.digital_workbook_responses;
CREATE POLICY workbook_response_owner_update ON public.digital_workbook_responses FOR UPDATE TO authenticated
 USING(user_id=(SELECT auth.uid()))
 WITH CHECK(user_id=(SELECT auth.uid()) AND public.can_edit_digital_workbook((
  SELECT s.workbook_id FROM public.digital_workbook_sections s WHERE s.id=section_id)));

-- ===========================================================================
-- PART E — Bookkeeping self-check constraint and guard trigger;
--          responses -> sections foreign-key re-assertion
-- ===========================================================================

-- Source M6 (supabase/migrations/20261210040500_allow_bookkeeping_
-- workbook_self_check.sql): the guard function, verbatim apart from
-- CREATE OR REPLACE. It restricts the 'selfCheck' answer key to sections
-- of the Bookkeeping workbook (slug
-- 'intuit-bookkeeping-guided-practice').
CREATE OR REPLACE FUNCTION rpc_private.guard_bookkeeping_workbook_self_check()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.digital_workbook_sections section
    join public.digital_workbooks workbook on workbook.id = section.workbook_id
    where section.id = new.section_id and workbook.slug = 'intuit-bookkeeping-guided-practice'
  ) then
    raise exception 'WORKBOOK_SELF_CHECK_SECTION_REQUIRED' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function rpc_private.guard_bookkeeping_workbook_self_check() from public;

-- Source M6, constraint swap. The founding table (Part B) carries the
-- pre-self-check answers CHECK under Postgres's automatic name
-- digital_workbook_responses_answers_check — the name M6 drops.
-- [Adaptation: M6 issues one ALTER TABLE with DROP + ADD; it is split
-- here into a DROP CONSTRAINT IF EXISTS and a DO block that adds the
-- replacement only when missing, so the package can be replayed. The
-- replacement CHECK body is verbatim, including NOT VALID: on a fresh QA
-- table there are no rows to validate, and M7's validation runs as the
-- separate post-commit step at the end of this file, exactly as the
-- source orders it.]
ALTER TABLE public.digital_workbook_responses
  DROP CONSTRAINT IF EXISTS digital_workbook_responses_answers_check;
DO $selfcheck$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.digital_workbook_responses'::regclass
      AND conname = 'digital_workbook_responses_answers_check'
  ) THEN
    ALTER TABLE public.digital_workbook_responses
      ADD CONSTRAINT digital_workbook_responses_answers_check CHECK (
        jsonb_typeof(answers) = 'object'
        and octet_length(answers::text) <= 60000
        and (answers - array['notes', 'practice1', 'practice2', 'practice3', 'nextGoal', 'selfCheck']) = '{}'::jsonb
        and jsonb_path_query_array(answers, '$.*?(@.type() != "string")') = '[]'::jsonb
        and (
          not (answers ? 'selfCheck')
          or (
            -- Match JavaScript trim and count UTF-16 units, including surrogate pairs.
            btrim(answers->>'selfCheck', U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''
            and char_length(answers->>'selfCheck')
              + char_length(regexp_replace(answers->>'selfCheck', U&'[^\+\010000-\+\10FFFF]', '', 'g')) <= 1000
          )
        )
      ) NOT VALID;
  END IF;
END; $selfcheck$;

-- Source M6, trigger (verbatim apart from the DROP TRIGGER IF EXISTS
-- adaptation; M6 creates it bare).
DROP TRIGGER IF EXISTS guard_bookkeeping_workbook_self_check ON public.digital_workbook_responses;
CREATE TRIGGER guard_bookkeeping_workbook_self_check
BEFORE INSERT OR UPDATE OF section_id, answers ON public.digital_workbook_responses
FOR EACH ROW WHEN (new.answers ? 'selfCheck')
EXECUTE FUNCTION rpc_private.guard_bookkeeping_workbook_self_check();

-- Source M9 (supabase/migrations/20261220130000_workbook_responses_
-- section_fk.sql), verbatim. On a fresh QA database the founding foreign
-- key from Part B already exists, so this DO block is a no-op; it is kept
-- so the package asserts the same invariant the source asserts, in the
-- same guarded way.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.digital_workbook_responses'::regclass
      AND c.contype = 'f'
      AND a.attname = 'section_id'
      AND c.confrelid = 'public.digital_workbook_sections'::regclass
  ) THEN
    ALTER TABLE public.digital_workbook_responses
      ADD CONSTRAINT digital_workbook_responses_section_id_fk
      FOREIGN KEY (section_id)
      REFERENCES public.digital_workbook_sections(id)
      ON DELETE RESTRICT
      NOT VALID;
  END IF;
END $$;

COMMIT;

-- ===========================================================================
-- POST-COMMIT STEP — run separately, after the transaction above commits.
-- Source M7 (supabase/migrations/20261210040600_validate_bookkeeping_
-- workbook_self_check.sql), verbatim. The source orders validation in a
-- separate transaction so regular workbook saves can continue; keep it
-- separate here too.
--
--   ALTER TABLE public.digital_workbook_responses
--     VALIDATE CONSTRAINT digital_workbook_responses_answers_check;
--
-- ===========================================================================
-- VERIFICATION — do not treat this package as staged until the readback
-- query set in RESTAGE-NOTES.md ("Readback expectations") has been run
-- twice with identical output. The set covers: columns for the five
-- staged tables (course_lessons 72, lesson_progress 21, workbook tables
-- as in v1), constraints (including which course_lessons foreign keys
-- the target guard landed vs. skipped), function identity arguments,
-- RLS flags (lesson_progress must read relforcerowsecurity = true),
-- policy names/expressions for the five staged tables (against the
-- land/skip lists in RESTAGE-NOTES.md), and trigger presence (none of
-- the production course_lessons / lesson_progress triggers is expected
-- in QA until its function is staged).
-- ===========================================================================
