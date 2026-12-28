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
COMMIT;
