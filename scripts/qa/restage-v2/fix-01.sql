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
-- FIX-1 — additive close-out of the two verified readback gaps
-- (Q1/Q2 double readback, Dec 28, 2026). Nothing dropped, nothing renamed.
--
-- 1) public.course_lessons: production (live dump, ordinals 16–17) holds
--    activity_type text NOT NULL DEFAULT 'standard'::text and
--    scenario_prompt text NULL. QA lacks both — the pre-convergence R2
--    readback listed them as present, so the convergence package's
--    dump-minus-QA set never included them. Forms verbatim from P1.
ALTER TABLE public.course_lessons
  ADD COLUMN IF NOT EXISTS activity_type text NOT NULL DEFAULT 'standard'::text;
ALTER TABLE public.course_lessons
  ADD COLUMN IF NOT EXISTS scenario_prompt text;

-- 2) public.digital_workbook_responses: the version column pre-existed
--    in QA without its founding CHECK (M1 carries CHECK (version > 0),
--    which Postgres names digital_workbook_responses_version_check), so
--    CONV-4's ADD COLUMN IF NOT EXISTS ... CHECK was a no-op for both
--    the column and the constraint. Add the constraint under its
--    production name, guarded. The table holds 0 rows.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.digital_workbook_responses'::regclass
                   AND conname = 'digital_workbook_responses_version_check') THEN
    ALTER TABLE public.digital_workbook_responses
      ADD CONSTRAINT digital_workbook_responses_version_check CHECK (version > 0);
  END IF;
END $$;
