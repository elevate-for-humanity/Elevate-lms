-- ============================================================================
-- QA WORKBOOK STAGING PACKAGE — Bookkeeping student flow
-- Target: isolated QA Supabase project ONLY
--         (elevate-lms-qa, project ref isdgjcdabhxxozarmxta)
-- Derived: December 28, 2026, from GitHub main of
--          elevate-for-humanity/Elevate-lms (read at main as it stood after
--          commit 4f3871ac7724). Schema/metadata only. Nothing in this file
--          was invented: every table, function, policy and constraint below
--          is copied verbatim from a named source file, with the small
--          idempotency adaptations listed in the header and flagged inline.
--
-- SCOPE — what this package stages:
--   * public.course_lessons and public.lesson_progress, in the repo's own
--     QA-contract form (see Source S1 — production has no founding
--     migration for these two tables; see STAGING-NOTES.md).
--   * public.digital_workbooks, public.digital_workbook_sections,
--     public.digital_workbook_responses, in current production form.
--   * rpc_private.workbook_program_access, rpc_private.workbook_admin_read,
--     public.can_edit_digital_workbook, public.save_digital_workbook_section.
--   * RLS enablement, grants and policies for the five tables above.
--   * The Bookkeeping self-check constraint swap and guard trigger, and the
--     responses -> sections foreign-key re-assertion.
--
-- DELIBERATELY NOT INCLUDED:
--   * No production data, no rows, no seeds, no INSERT/UPDATE of content.
--     (Data statements inside source migrations — e.g. the products rows in
--     20261028022303, the section row in 20261209003000, the path backfill
--     in 20261028031137, the lesson backfill in 20261214122000, and every
--     seed row inside the QA contract file — are omitted on purpose.)
--   * Store-purchase access (rpc_private.workbook_purchase_access and the
--     products / user_entitlements / store_orders tables it reads): not
--     staged in QA; see the production-delta register in STAGING-NOTES.md.
--   * Instructor / program-holder branches of the workbook access helpers:
--     their current production bodies read tables that are not staged in
--     QA (instructor_assignments, instructor_curriculum_licenses,
--     agreement_versions, license_agreement_acceptances,
--     program_holder_programs, program_courses). The enrollment branch —
--     the branch the Bookkeeping student flow exercises — is staged in
--     full. See STAGING-NOTES.md, "Production-delta register".
--   * Workbook editor-release machinery from 20261214122000 (triggers and
--     private functions that read ultimate_course_builds and other
--     unstaged tables), except its course_lessons status CHECK, which is
--     included in Part A.
--   * Production lesson_progress tenant/partner policies and triggers
--     (they read get_current_tenant_id(), is_admin(), is_super_admin(),
--     training_enrollments, apprentice_placements, shop_staff — none
--     staged in QA). QA-scoped policies from Source S1 are staged instead.
--   * The storage-bucket guard and pdf path backfill from 20261028031137
--     (storage prerequisite + data). Only its column is staged.
--
-- SOURCES, IN THE ORDER APPLIED (full register in STAGING-NOTES.md):
--   S1  scripts/qa/qa-portal-e2e-schema-contract.sql
--       (QA-only contract already used by the isolated-QA browser suite;
--       source for Part A and for can_edit_digital_workbook)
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
--       (course_lessons status CHECK only)
--   M9  supabase/migrations/20261220130000_workbook_responses_section_fk.sql
--   Function lineage (latest definitions win; bodies in Part C carry their
--   own source labels):
--     rpc_private.workbook_program_access .... M1 form staged; current
--       production form (20261214130000, via 20261118212718 and
--       20261212070000) is a documented prerequisite — see STAGING-NOTES.md.
--     rpc_private.workbook_admin_read ........ M1 (never amended).
--     public.can_edit_digital_workbook ....... S1 form staged; production
--       lineage M2 -> 20261210151333 -> 20261214130000 is a documented
--       prerequisite — see STAGING-NOTES.md.
--     public.save_digital_workbook_section ... M1 (never amended; the S1
--       copy is byte-identical in body).
--
-- IDEMPOTENCY ADAPTATIONS (flagged inline wherever they occur):
--   * "CREATE TABLE" in M1 replayed as "CREATE TABLE IF NOT EXISTS".
--   * "CREATE INDEX" in M1 replayed as "CREATE INDEX IF NOT EXISTS".
--   * "CREATE FUNCTION" replayed as "CREATE OR REPLACE FUNCTION".
--   * Every CREATE POLICY is preceded by "DROP POLICY IF EXISTS" for the
--     same policy name (M2 onward does this in source; M1 does not).
--   * The M6 constraint swap is split into a DROP CONSTRAINT IF EXISTS and
--     a DO block that adds the replacement only when it is missing.
--   * The M6 trigger is preceded by DROP TRIGGER IF EXISTS.
--   No column, constraint body, function body, policy expression or grant
--   was altered by these adaptations.
--
-- RUN TWICE RULE: after applying, run the readback queries in
-- STAGING-NOTES.md ("Readback query set") twice and compare the outputs;
-- they must be identical, and the function identity arguments must match
-- the values listed there.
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

-- ===========================================================================
-- PART A — public.course_lessons and public.lesson_progress
-- Source S1: scripts/qa/qa-portal-e2e-schema-contract.sql (verbatim blocks).
--
-- Why a QA-contract source instead of a production migration: production
-- has no founding migration for either table. The baseline migration
-- (supabase/migrations/00000000000000_baseline.sql) is an explicit no-op
-- placeholder stating the schema was created manually via the Supabase
-- dashboard before migrations were set up, and every later migration only
-- alters these tables. S1 is the repo's own QA-only definition of both
-- tables, written for this same isolated QA project and guarded by the
-- same identity row. Production differences that are NOT staged are
-- registered in STAGING-NOTES.md.
--
-- FK prerequisites, both already staged in QA (verified against
-- scripts/qa/bootstrap-core-schema-20261119.sql): public.courses (with
-- program_id, is_active, and status of type public.course_status) and
-- auth.users (present in every Supabase project).
-- The QA `lessons` table staged by the core stage is NOT touched.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS public.course_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  module_id uuid,
  title text NOT NULL,
  slug text NOT NULL,
  content text,
  content_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  rendered_html text,
  video_url text,
  video_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  duration_minutes integer NOT NULL DEFAULT 0,
  lesson_type text NOT NULL DEFAULT 'lesson',
  learning_objectives jsonb NOT NULL DEFAULT '[]'::jsonb,
  quiz_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  key_terms jsonb NOT NULL DEFAULT '[]'::jsonb,
  activities jsonb NOT NULL DEFAULT '[]'::jsonb,
  passing_score integer NOT NULL DEFAULT 80,
  is_published boolean NOT NULL DEFAULT false,
  is_required boolean NOT NULL DEFAULT true,
  order_index integer NOT NULL DEFAULT 1,
  resources jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(course_id, slug)
);

-- Production alignment, source M8
-- (supabase/migrations/20261214122000_workbook_editor_release.sql, first
-- statement, verbatim): the current production CHECK on
-- course_lessons.status. QA note: the staged public.courses.status uses
-- the public.course_status enum; course_lessons.status in S1 is text, so
-- the production CHECK is the applicable form. The DROP/ADD pair is the
-- source's own idempotency pattern.
ALTER TABLE public.course_lessons
  DROP CONSTRAINT IF EXISTS course_lessons_status_check,
  ADD CONSTRAINT course_lessons_status_check
    CHECK (status IN ('draft', 'in_production', 'published', 'archived')),
  DROP CONSTRAINT IF EXISTS course_lessons_editor_private,
  ADD CONSTRAINT course_lessons_editor_private
    CHECK (status <> 'in_production' OR is_published IS false);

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

-- S1 lesson-access function (verbatim). Note: production also has a
-- public.can_access_lesson(uuid,uuid) with a different body (educator /
-- pacing based, latest tracked definition in
-- 20261118212718_assigned_educator_materials_read_and_holder_course_
-- mapping.sql, building on an rpc_private.can_access_lesson that is not
-- staged in QA). The S1 form is the QA definition and is what the QA
-- policies in this package rely on; the production form is registered as
-- a prerequisite in STAGING-NOTES.md, not silently substituted.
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

ALTER TABLE public.course_lessons ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS qa_course_lessons_service ON public.course_lessons;
CREATE POLICY qa_course_lessons_service ON public.course_lessons
  FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS qa_course_lessons_enrolled_read ON public.course_lessons;
CREATE POLICY qa_course_lessons_enrolled_read ON public.course_lessons
  FOR SELECT TO authenticated USING (
    is_published AND private.can_access_course_lesson(course_id, id)
  );
GRANT SELECT ON public.course_lessons TO authenticated;
GRANT ALL ON public.course_lessons TO service_role;

CREATE TABLE IF NOT EXISTS public.lesson_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  lesson_id uuid NOT NULL REFERENCES public.course_lessons(id) ON DELETE CASCADE,
  completed boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, lesson_id)
);
ALTER TABLE public.lesson_progress ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS qa_lesson_progress_service ON public.lesson_progress;
CREATE POLICY qa_lesson_progress_service ON public.lesson_progress FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS qa_lesson_progress_owner ON public.lesson_progress;
CREATE POLICY qa_lesson_progress_owner ON public.lesson_progress FOR SELECT TO authenticated USING (user_id = auth.uid());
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
-- query set in STAGING-NOTES.md has been run twice with identical output.
-- The set covers: columns for the five staged tables, constraints,
-- function identity arguments for the four Part C functions, RLS flags,
-- and policy names/expressions for the five staged tables.
-- ===========================================================================
