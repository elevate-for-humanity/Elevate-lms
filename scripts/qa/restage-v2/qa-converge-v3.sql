-- ============================================================================
-- QA CONVERGENCE PACKAGE v3 — bring QA's EXISTING tables to production form
-- Target: isolated QA Supabase project ONLY
--         (elevate-lms-qa, project ref isdgjcdabhxxozarmxta)
-- Derived: December 28, 2026. Schema/metadata only. No data statements:
-- this file contains no INSERT, UPDATE, DELETE, TRUNCATE or COPY, drops
-- no column, and renames nothing.
--
-- WHY THIS PACKAGE EXISTS: qa-restage-v2.sql was written on the
-- assumption that its five target tables did not exist in QA and would
-- be created fresh. Live readbacks R1–R12 (December 28, 2026) proved
-- all five already exist in QA in earlier forms, so restage chunks 1–2
-- landed only the identity guard, the schemas and the
-- public.lesson_type enum, and chunk 3 (the course_lessons
-- constraint block) failed: the existing 24-column course_lessons has
-- no compliance_profile_key for its foreign key to reference. This
-- package converges the existing tables' COLUMNS (and the handful of
-- named column-adjacent items below) to the production forms the
-- restage package targets, so restage chunks 3–12 can then run
-- unchanged: every constraint, index, policy, trigger and function in
-- qa-restage-v2.sql is name-guarded or IF NOT EXISTS, and lands
-- against the converged tables exactly as RESTAGE-NOTES.md describes
-- (with the adjusted expectations in CONVERGE-NOTES.md).
--
-- RUN ORDER: this package FIRST, then qa-restage-v2.sql chunks 3–12,
-- then the M7 post-commit validation step kept at the end of
-- qa-restage-v2.sql.
--
-- SOURCES (the target definition of every statement is one of these;
-- each section cites its source inline):
--   P1  qa-restage-v2.sql Part A' = supabase/migrations/
--       20261228160000_record_course_lessons_production_definition.sql,
--       cross-checked line by line against PRODUCTION-DUMP-20261228.md
--       §course_lessons (fingerprints beea011e… / b023ced5…): the two
--       agree on all 72 columns, types, defaults and nullability.
--   P2  qa-restage-v2.sql Part B' = supabase/migrations/
--       20261228170000_record_lesson_progress_production_definition.sql,
--       cross-checked against PRODUCTION-DUMP-20261228.md
--       §lesson_progress: the two agree on all 21 columns.
--   M1  qa-restage-v2.sql Part B = supabase/migrations/
--       20261028003222_digital_workbook_account_saves.sql (workbook
--       tables' founding — and, per the restage package, current —
--       production form), plus M3's pdf_storage_path column (Part B).
--   QA readbacks R1–R12 (December 28, 2026): QA's actual current
--       columns, defaults, nullability, constraints and row counts,
--       reproduced per table in CONVERGE-NOTES.md.
--
-- RULES THIS PACKAGE FOLLOWS:
--   * Additive first: every production column missing in QA is added
--     with its production type, default and nullability. Every missing
--     NOT NULL column carries a production default (verified per
--     column in CONVERGE-NOTES.md), so the existing rows (1 in
--     course_lessons, 147 in lesson_progress, 2 / 59 / 0 in the
--     workbook tables) take the default on ADD COLUMN — that is the
--     column's own production semantics, not a data edit. There is NO
--     missing column that is NOT NULL without a default, in either
--     big table, so no column is left at a weaker nullability than
--     production's: column-level convergence is complete, with zero
--     column deviations (see CONVERGE-NOTES.md).
--   * Type changes only where a shared column's type genuinely
--     differs: exactly one — course_lessons.key_terms jsonb -> text.
--   * SET NOT NULL only behind a DO-block gate that counts NULL rows
--     first and RAISES (aborting this package, changing nothing) if
--     any exist at apply time: lesson_progress.enrollment_id
--     (pre-verified 0 NULLs in R12 — the gate is the apply-time
--     re-check), digital_workbooks.program_id, and
--     digital_workbook_sections.unit / .pdf_page (counts not
--     pre-verified; the gate reports the count in its exception).
--   * The lesson_progress user_id foreign key is re-pointed from
--     auth.users to public.profiles (production's target, P2) behind
--     a gate that first verifies every non-null user_id has a
--     profiles row and raises with the orphan count otherwise. The
--     re-point matters beyond tidiness: qa-restage-v2.sql Part B'
--     adds this constraint guarded on its NAME, and QA already holds
--     the name pointing at auth.users — without the re-point, the
--     wrong target would survive every restage run.
--   * course_lessons_status_check is replaced with production's
--     definition (QA's lacks 'in_production') only when the live
--     definition actually lacks it — definition-guarded, not
--     name-guarded, because the name already exists with the wrong
--     body and Part A' chunk 3's name guard would skip it forever.
--   * Kept extras and kept divergences (QA columns production does
--     not record, duplicate constraints, FK delete-action
--     differences, the responses primary-key shape, the two sections
--     CHECKs this package deliberately does not add) are listed BY
--     NAME in CONVERGE-NOTES.md. Nothing is silently dropped or
--     silently left: if it is not converged here, it is named there.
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

-- ===========================================================================
-- SECTION CL — public.course_lessons column convergence
-- Source P1 (Part A' CREATE TABLE; dump §course_lessons columns 1–72).
-- QA holds 24 of the 72 columns (R2); 48 are added here. Of QA's 24,
-- seven carry defaults production does not have, six are NOT NULL
-- where production is nullable, one (order_index) is NOT NULL in
-- both and only loses its default, one (lesson_type) has the right
-- nullability but the wrong default cast, and one (key_terms) has
-- the wrong type.
-- ===========================================================================

-- CL-1 — the 34 missing NULLABLE columns, verbatim from P1 (dump
-- positions 4, 21, 22, 24, 26, 31, 32, 33, 34, 38, 39, 41, 42, 43, 44,
-- 47, 48, 49, 50, 51, 52, 53, 54, 55, 57, 58, 59, 60, 61, 62, 64, 65,
-- 67, 72). required_artifacts and bullet_points are nullable WITH
-- production defaults, as P1 records them.
ALTER TABLE public.course_lessons
  ADD COLUMN IF NOT EXISTS legacy_lesson_id uuid,
  ADD COLUMN IF NOT EXISTS partner_exam_code text,
  ADD COLUMN IF NOT EXISTS legacy_curriculum_id text,
  ADD COLUMN IF NOT EXISTS video_config jsonb,
  ADD COLUMN IF NOT EXISTS rendered_html text,
  ADD COLUMN IF NOT EXISTS generator_prompt text,
  ADD COLUMN IF NOT EXISTS last_generated_at timestamptz,
  ADD COLUMN IF NOT EXISTS domain_key text,
  ADD COLUMN IF NOT EXISTS required_skill_id uuid,
  ADD COLUMN IF NOT EXISTS competency_checks jsonb,
  ADD COLUMN IF NOT EXISTS instructor_notes text,
  ADD COLUMN IF NOT EXISTS unlock_rule text,
  ADD COLUMN IF NOT EXISTS required_artifacts text[] DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS rubric_id uuid,
  ADD COLUMN IF NOT EXISTS script_text text,
  ADD COLUMN IF NOT EXISTS published_at timestamptz,
  ADD COLUMN IF NOT EXISTS published_by uuid,
  ADD COLUMN IF NOT EXISTS previous_version_id uuid,
  ADD COLUMN IF NOT EXISTS org_id uuid,
  ADD COLUMN IF NOT EXISTS media_asset_id uuid,
  ADD COLUMN IF NOT EXISTS script text,
  ADD COLUMN IF NOT EXISTS bullet_points jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS duration_seconds integer,
  ADD COLUMN IF NOT EXISTS scene_data jsonb,
  ADD COLUMN IF NOT EXISTS video_job_id uuid,
  ADD COLUMN IF NOT EXISTS video_error text,
  ADD COLUMN IF NOT EXISTS video_generated_at timestamptz,
  ADD COLUMN IF NOT EXISTS hour_category text,
  ADD COLUMN IF NOT EXISTS evidence_type text,
  ADD COLUMN IF NOT EXISTS delivery_method text,
  ADD COLUMN IF NOT EXISTS instructor_requirement jsonb,
  ADD COLUMN IF NOT EXISTS minimum_seat_time_minutes integer,
  ADD COLUMN IF NOT EXISTS compliance_profile_key text,
  ADD COLUMN IF NOT EXISTS media_verified_at timestamptz;

-- CL-2 — the 14 missing NOT NULL columns; every one carries its
-- production default in P1 (dump positions 27, 28, 29, 30, 35, 36, 40,
-- 46, 56, 63, 66, 69, 70, 71), so ADD COLUMN fills QA's single
-- existing row with the production default and the NOT NULL lands in
-- the same statement. No missing column in this table is NOT NULL
-- without a default — verified column by column in CONVERGE-NOTES.md.
ALTER TABLE public.course_lessons
  ADD COLUMN IF NOT EXISTS generation_status text NOT NULL DEFAULT 'queued'::text,
  ADD COLUMN IF NOT EXISTS locked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ai_generated boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approved boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS required_reps integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS requires_verification boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS practical_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS video_status text NOT NULL DEFAULT 'pending'::text,
  ADD COLUMN IF NOT EXISTS requires_instructor_signoff boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fieldwork_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS media_origin text NOT NULL DEFAULT 'none'::text,
  ADD COLUMN IF NOT EXISTS media_quality_status text NOT NULL DEFAULT 'unverified'::text,
  ADD COLUMN IF NOT EXISTS media_quality_evidence jsonb NOT NULL DEFAULT '{}'::jsonb;

-- CL-3 — key_terms: the one genuine type difference on a shared
-- column. QA: jsonb NOT NULL DEFAULT '[]'::jsonb (R2). Production:
-- text, nullable, no default (P1; dump position 18). jsonb -> text
-- via ::text is a total cast (it renders the JSON text), safe for
-- QA's single row without a gate. The default is dropped first so
-- the type change never has to cast a jsonb default expression.
ALTER TABLE public.course_lessons
  ALTER COLUMN key_terms DROP DEFAULT,
  ALTER COLUMN key_terms TYPE text USING key_terms::text,
  ALTER COLUMN key_terms DROP NOT NULL;

-- CL-4 — nullability alignment on the remaining shared columns.
-- Production is nullable for all five (P1; dump positions 23, 37, 11,
-- 10, 25); QA holds all five NOT NULL (R2). order_index is NOT the
-- sixth: production has it NOT NULL (dump position 9), so it is
-- deliberately absent here and keeps QA's NOT NULL.
ALTER TABLE public.course_lessons
  ALTER COLUMN duration_minutes DROP NOT NULL,
  ALTER COLUMN learning_objectives DROP NOT NULL,
  ALTER COLUMN quiz_questions DROP NOT NULL,
  ALTER COLUMN passing_score DROP NOT NULL,
  ALTER COLUMN activities DROP NOT NULL;

-- CL-5 — default alignment on shared columns. Production has NO
-- default for these six (P1; dump positions 23, 10, 9, 11, 37, 25);
-- QA carries defaults 0 / 80 / 1 / '[]' / '[]' / '[]' (R2). And
-- lesson_type's default gains production's cast: QA has
-- 'lesson'::text, production 'lesson'::lesson_type (P1; dump
-- position 8) — the enum was staged by restage chunk 2.
ALTER TABLE public.course_lessons
  ALTER COLUMN duration_minutes DROP DEFAULT,
  ALTER COLUMN passing_score DROP DEFAULT,
  ALTER COLUMN order_index DROP DEFAULT,
  ALTER COLUMN quiz_questions DROP DEFAULT,
  ALTER COLUMN learning_objectives DROP DEFAULT,
  ALTER COLUMN activities DROP DEFAULT,
  ALTER COLUMN lesson_type SET DEFAULT 'lesson'::lesson_type;

-- CL-6 — course_lessons_status_check definition fix. QA's CHECK is
-- status IN ('draft','published','archived') (R11); production's adds
-- 'in_production' (P1 constraint block; dump §course_lessons
-- constraints). Definition-guarded: the swap runs only when the live
-- definition lacks 'in_production', so a replay against an already-
-- converged table is a no-op, and restage chunk 3's name guard then
-- correctly leaves the converged definition in place. QA's single
-- row has status 'published' (R8), which satisfies the production
-- list, so the re-add validates.
DO $conv_status$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint
  WHERE conrelid = 'public.course_lessons'::regclass
    AND conname = 'course_lessons_status_check'
    AND contype = 'c';
  IF v_def IS NULL THEN
    ALTER TABLE public.course_lessons
      ADD CONSTRAINT course_lessons_status_check
      CHECK ((status = ANY (ARRAY['draft'::text, 'in_production'::text, 'published'::text, 'archived'::text])));
  ELSIF position('in_production' IN v_def) = 0 THEN
    ALTER TABLE public.course_lessons DROP CONSTRAINT course_lessons_status_check;
    ALTER TABLE public.course_lessons
      ADD CONSTRAINT course_lessons_status_check
      CHECK ((status = ANY (ARRAY['draft'::text, 'in_production'::text, 'published'::text, 'archived'::text])));
  END IF;
END; $conv_status$;

-- ===========================================================================
-- SECTION LP — public.lesson_progress column convergence
-- Source P2 (Part B' CREATE TABLE; dump §lesson_progress columns).
-- QA holds 15 of the 21 columns (R4); 6 are added here, all nullable
-- in production. Of QA's 15, three are NOT NULL where production is
-- nullable, one is nullable where production is NOT NULL, and the
-- user_id foreign key points at the wrong table.
-- ===========================================================================

-- LP-1 — the 6 missing columns, verbatim from P2 (dump positions 8,
-- 13, 15, 17, 18, 19). All nullable; the two defaults are
-- production's.
ALTER TABLE public.lesson_progress
  ADD COLUMN IF NOT EXISTS last_position_seconds integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS course_slug text,
  ADD COLUMN IF NOT EXISTS last_position text,
  ADD COLUMN IF NOT EXISTS engagement_verified boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS engagement_verified_by uuid,
  ADD COLUMN IF NOT EXISTS engagement_verified_at timestamptz;

-- LP-2 — nullability alignment: production has user_id, completed and
-- created_at NULLABLE (P2; dump positions 2, 5, 9); QA holds all
-- three NOT NULL (R4). Every other shared column's nullability and
-- default already match production (verified in CONVERGE-NOTES.md).
ALTER TABLE public.lesson_progress
  ALTER COLUMN user_id DROP NOT NULL,
  ALTER COLUMN completed DROP NOT NULL,
  ALTER COLUMN created_at DROP NOT NULL;

-- LP-3 — enrollment_id SET NOT NULL (production: NOT NULL, P2; dump
-- position 11; QA: nullable, R4), gated: R12 pre-verified zero NULLs
-- among QA's 147 rows; this gate is the apply-time re-check and
-- raises with the live count if that has changed, aborting the
-- package rather than failing mid-ALTER with no explanation.
DO $conv_gate$
DECLARE
  v_nulls integer;
BEGIN
  SELECT count(*) INTO v_nulls
  FROM public.lesson_progress
  WHERE enrollment_id IS NULL;
  IF v_nulls > 0 THEN
    RAISE EXCEPTION 'CONVERGE_GATE: public.lesson_progress.enrollment_id has % NULL rows at apply time; refusing SET NOT NULL (R12 pre-verified 0)', v_nulls;
  END IF;
  ALTER TABLE public.lesson_progress ALTER COLUMN enrollment_id SET NOT NULL;
END; $conv_gate$;

-- LP-4 — user_id foreign-key re-point. QA's
-- lesson_progress_user_id_fkey references auth.users (R9/R11);
-- production's references public.profiles(id) ON DELETE CASCADE (P2
-- constraint block; dump §lesson_progress constraints). Target-aware:
-- the swap runs only when the existing constraint of that name does
-- not already point at public.profiles, so replays are no-ops. The
-- gate first verifies every non-null user_id among the 147 rows has
-- a profiles row and raises with the orphan count otherwise — the
-- ADD CONSTRAINT would fail on exactly those rows, so the gate
-- reports the same fact as a named refusal instead of a bare
-- foreign-key error after the DROP.
DO $conv_fk$
DECLARE
  v_target regclass;
  v_orphans integer;
BEGIN
  SELECT confrelid INTO v_target
  FROM pg_constraint
  WHERE conrelid = 'public.lesson_progress'::regclass
    AND conname = 'lesson_progress_user_id_fkey'
    AND contype = 'f';
  IF v_target IS NOT NULL AND v_target <> 'public.profiles'::regclass THEN
    SELECT count(*) INTO v_orphans
    FROM public.lesson_progress lp
    WHERE lp.user_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = lp.user_id);
    IF v_orphans > 0 THEN
      RAISE EXCEPTION 'CONVERGE_GATE: % public.lesson_progress rows have user_id with no public.profiles row; refusing to re-point lesson_progress_user_id_fkey from % to public.profiles', v_orphans, v_target;
    END IF;
    ALTER TABLE public.lesson_progress DROP CONSTRAINT lesson_progress_user_id_fkey;
    ALTER TABLE public.lesson_progress
      ADD CONSTRAINT lesson_progress_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
  END IF;
END; $conv_fk$;

-- LP-5 — RLS: production enables AND FORCES row level security on
-- this table (P2; dump row counts table). QA has it enabled, not
-- forced (R10). (qa-restage-v2.sql Part B' issues the same FORCE;
-- kept here so this package leaves the table at production flags on
-- its own. Idempotent.)
ALTER TABLE public.lesson_progress FORCE ROW LEVEL SECURITY;

-- ===========================================================================
-- SECTION WB — public.digital_workbooks column convergence
-- Source M1 (Part B CREATE TABLE) + M3's pdf_storage_path (Part B).
-- QA holds all 8 package columns PLUS a kept extra, created_at (R6).
-- The one genuine column difference: program_id is nullable in QA,
-- NOT NULL in M1. QA's two rows are converged by the gated SET NOT
-- NULL below. Kept, and named in CONVERGE-NOTES.md: the created_at
-- extra, and the program_id FK's ON DELETE SET NULL action (M1's
-- inline REFERENCES carries no action — NO ACTION); the FK itself is
-- outside this package's column scope and is not touched.
-- ===========================================================================

-- WB-1 — program_id SET NOT NULL, gated on QA's 2 rows (NULL count
-- not pre-verified by any readback; the gate raises with the count).
DO $conv_gate$
DECLARE
  v_nulls integer;
BEGIN
  SELECT count(*) INTO v_nulls
  FROM public.digital_workbooks
  WHERE program_id IS NULL;
  IF v_nulls > 0 THEN
    RAISE EXCEPTION 'CONVERGE_GATE: public.digital_workbooks.program_id has % NULL rows at apply time; refusing SET NOT NULL', v_nulls;
  END IF;
  ALTER TABLE public.digital_workbooks ALTER COLUMN program_id SET NOT NULL;
END; $conv_gate$;

-- ===========================================================================
-- SECTION WS — public.digital_workbook_sections column convergence
-- Source M1 (Part B CREATE TABLE). QA holds the same 8 column names
-- (R6), with three column differences: unit and pdf_page are nullable
-- in QA but NOT NULL in M1, and prompts carries a DEFAULT '[]'::jsonb
-- that M1 does not have. Named in CONVERGE-NOTES.md and NOT touched
-- here: M1's two inline CHECKs (section_number > 0; prompts is a
-- 3-element array) are absent in QA and are not added by this package
-- (reason recorded in the notes), and both FKs' ON DELETE CASCADE
-- actions differ from M1's bare REFERENCES (NO ACTION).
-- ===========================================================================

-- WS-1 — unit SET NOT NULL, gated on QA's 59 rows.
DO $conv_gate$
DECLARE
  v_nulls integer;
BEGIN
  SELECT count(*) INTO v_nulls
  FROM public.digital_workbook_sections
  WHERE unit IS NULL;
  IF v_nulls > 0 THEN
    RAISE EXCEPTION 'CONVERGE_GATE: public.digital_workbook_sections.unit has % NULL rows at apply time; refusing SET NOT NULL', v_nulls;
  END IF;
  ALTER TABLE public.digital_workbook_sections ALTER COLUMN unit SET NOT NULL;
END; $conv_gate$;

-- WS-2 — pdf_page SET NOT NULL, gated on QA's 59 rows.
DO $conv_gate$
DECLARE
  v_nulls integer;
BEGIN
  SELECT count(*) INTO v_nulls
  FROM public.digital_workbook_sections
  WHERE pdf_page IS NULL;
  IF v_nulls > 0 THEN
    RAISE EXCEPTION 'CONVERGE_GATE: public.digital_workbook_sections.pdf_page has % NULL rows at apply time; refusing SET NOT NULL', v_nulls;
  END IF;
  ALTER TABLE public.digital_workbook_sections ALTER COLUMN pdf_page SET NOT NULL;
END; $conv_gate$;

-- WS-3 — prompts default alignment: M1 defines prompts jsonb NOT
-- NULL with no default; QA carries DEFAULT '[]'::jsonb (R6).
ALTER TABLE public.digital_workbook_sections
  ALTER COLUMN prompts DROP DEFAULT;

-- ===========================================================================
-- SECTION WR — public.digital_workbook_responses column convergence
-- Source M1 (Part B CREATE TABLE). QA holds 7 columns (R6): the four
-- M1 columns user_id / section_id / answers / updated_at, plus three
-- kept extras — id (its primary key), workbook_id, created_at. QA is
-- MISSING two M1 columns, reviewed and version, and they are not
-- optional: qa-restage-v2.sql Part C's save RPC
-- (public.save_digital_workbook_section) INSERTs reviewed and
-- UPDATEs version on this table, so without them the staged RPC
-- fails on its first call. Both are added here at their full M1
-- definitions. QA has 0 rows in this table (R7), so the NOT NULL
-- adds and the version CHECK validate trivially. Named in
-- CONVERGE-NOTES.md and NOT touched here: the primary-key shape
-- (production's composite (user_id, section_id) vs QA's id PK — the
-- (user_id, section_id) UNIQUE QA already holds is what the save
-- RPC's ON CONFLICT targets), the section_id FK's CASCADE action
-- (M1: NO ACTION), and the answers CHECK (qa-restage-v2.sql Part E
-- swaps it to the M6 form when chunks resume — do not touch it here).
-- ===========================================================================

-- WR-1 — reviewed, verbatim from M1 (Part B).
ALTER TABLE public.digital_workbook_responses
  ADD COLUMN IF NOT EXISTS reviewed boolean NOT NULL DEFAULT false;

-- WR-2 — version, verbatim from M1 (Part B), including its inline
-- CHECK (version > 0), which Postgres names
-- digital_workbook_responses_version_check.
ALTER TABLE public.digital_workbook_responses
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1 CHECK (version > 0);

COMMIT;

-- ===========================================================================
-- VERIFICATION — do not treat convergence as landed until the
-- readback set in CONVERGE-NOTES.md (the RESTAGE-NOTES.md Q1–Q6 set
-- with adjusted expectations) has been run after this package AND
-- after qa-restage-v2.sql chunks 3–12 plus the M7 validation step,
-- twice, with identical output. Column expectations after BOTH
-- packages: course_lessons 72, lesson_progress 21, digital_workbooks
-- 9, digital_workbook_sections 8, digital_workbook_responses 9 —
-- 119 rows in Q1. (The task brief for this package stated 117 on the
-- premise that responses needed no additions; the sources say
-- otherwise — responses lacks reviewed and version, which Part C's
-- save RPC writes. See CONVERGE-NOTES.md, "Deviations from the
-- brief's premises".)
-- ===========================================================================
