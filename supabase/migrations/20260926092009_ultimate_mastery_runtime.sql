-- 20260926092009_ultimate_mastery_runtime: record of the migration applied to production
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

CREATE TABLE IF NOT EXISTS public.ultimate_objective_mastery (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, course_id uuid NOT NULL, lesson_id uuid, objective_id text NOT NULL, state text NOT NULL DEFAULT 'not_started', score numeric, practical_evidence_approved boolean NOT NULL DEFAULT false, attempts integer NOT NULL DEFAULT 0, remediation_count integer NOT NULL DEFAULT 0, evidence jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(user_id, course_id, objective_id)); CREATE TABLE IF NOT EXISTS public.ultimate_remediation_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, course_id uuid NOT NULL, lesson_id uuid, objective_id text NOT NULL, failed_assessment_id text, return_to_teaching_cue text, different_explanation jsonb, different_example jsonb, guided_practice jsonb, independent_practice jsonb, reassessment jsonb, status text NOT NULL DEFAULT 'assigned', created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz); CREATE INDEX IF NOT EXISTS ultimate_mastery_user_course_idx ON public.ultimate_objective_mastery(user_id, course_id); CREATE INDEX IF NOT EXISTS ultimate_remediation_user_course_idx ON public.ultimate_remediation_events(user_id, course_id); ALTER TABLE public.ultimate_objective_mastery ENABLE ROW LEVEL SECURITY; ALTER TABLE public.ultimate_remediation_events ENABLE ROW LEVEL SECURITY;
