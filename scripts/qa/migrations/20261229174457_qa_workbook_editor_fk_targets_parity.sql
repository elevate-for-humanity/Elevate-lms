-- Isolated QA only. Workbook-editor surface: FK-target tables parity for
-- project isdgjcdabhxxozarmxta. Closes the last named remainder of
-- 20261229113626 (qa_workbook_editor_surface_constraint_parity), whose
-- report section 4 recorded two production foreign keys on
-- public.course_lessons that could not be staged in QA because their
-- target tables were not staged in QA at all:
--   course_lessons_previous_version_fk
--     FOREIGN KEY (previous_version_id) REFERENCES course_lesson_versions(id)
--     ON DELETE SET NULL
--   course_lessons_rubric_id_fkey
--     FOREIGN KEY (rubric_id) REFERENCES rubrics(id) ON DELETE SET NULL
-- This file stages the two target tables definition-identical to
-- production and then adds the two FKs with their production constraint
-- names and definitions. Captured verbatim from production
-- (cuxzzpsyufcewtmicszk, 2026-12-29: information_schema/pg_attribute
-- columns, pg_get_constraintdef, pg_indexes, pg_policies, relacl):
--   course_lesson_versions  22 cols, 4 constraints, 4 indexes (2 from
--                           constraints), RLS on (not forced), grants
--                           postgres + service_role full and
--                           authenticated SELECT, 2 policies
--                           (lesson_versions_read,
--                           require_privileged_aal2 RESTRICTIVE)
--   rubrics                 7 cols, 2 constraints, 1 index (the PK),
--                           RLS on (not forced), grants postgres +
--                           service_role full, 2 policies
--                           (admins_manage_rubrics,
--                           instructors_read_rubrics)
-- Dependency closure, checked live before staging: the two tables' own
-- foreign keys point at public.course_lessons and auth.users, both
-- already present in QA; the lesson_versions_read policy reads
-- public.profiles (present in QA) and the require_privileged_aal2
-- policy calls security_private.privileged_session_mfa_satisfied(),
-- which already exists in QA. All column types are built-in; no
-- sequences, no enums. Production holds NO triggers on either table
-- (pg_trigger census), so none are staged. Both tables are created
-- empty, as QA staging intends; no production data is copied.
-- QA's course_lessons already carries both referencing columns
-- (previous_version_id, rubric_id, both uuid nullable, matching
-- production) and holds 0 non-NULL values in either (19 rows), so both
-- FKs validate immediately with no data change.
-- Do not replay into production; production already holds all of this.
-- Apply after 20261229113626 (qa_workbook_editor_surface_constraint_parity).
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref='isdgjcdabhxxozarmxta') THEN RAISE EXCEPTION 'QA identity mismatch'; END IF; END $$;

-- course_lesson_versions (verbatim production shape).
CREATE TABLE IF NOT EXISTS public.course_lesson_versions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  lesson_id uuid NOT NULL,
  version integer NOT NULL,
  title text NOT NULL,
  lesson_type text NOT NULL,
  order_index integer,
  content jsonb,
  rendered_html text,
  video_url text,
  video_config jsonb,
  quiz_questions jsonb,
  passing_score integer,
  practical_required boolean,
  competency_checks jsonb,
  learning_objectives jsonb,
  activities jsonb,
  duration_minutes integer,
  instructor_notes text,
  status text,
  published_at timestamp with time zone NOT NULL DEFAULT now(),
  published_by uuid,
  change_summary text,
  CONSTRAINT course_lesson_versions_pkey PRIMARY KEY (id),
  CONSTRAINT course_lesson_versions_lesson_id_version_key UNIQUE (lesson_id, version),
  CONSTRAINT course_lesson_versions_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES public.course_lessons(id) ON DELETE CASCADE,
  CONSTRAINT course_lesson_versions_published_by_fkey FOREIGN KEY (published_by) REFERENCES auth.users(id)
);
CREATE INDEX IF NOT EXISTS idx_course_lesson_versions_lesson_id ON public.course_lesson_versions USING btree (lesson_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_fk_course_lesson_versions_a650595879a2 ON public.course_lesson_versions USING btree (published_by);

-- rubrics (verbatim production shape).
CREATE TABLE IF NOT EXISTS public.rubrics (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL,
  program_slug text,
  criteria jsonb NOT NULL DEFAULT '[]'::jsonb,
  passing_threshold integer,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT rubrics_pkey PRIMARY KEY (id),
  CONSTRAINT rubrics_passing_threshold_check CHECK (((passing_threshold >= 0) AND (passing_threshold <= 100)))
);

-- RLS and grants, matching production relacl exactly:
--   course_lesson_versions {postgres=arwdDxtm, service_role=arwdDxtm, authenticated=r}
--   rubrics                {postgres=arwdDxtm, service_role=arwdDxtm}
ALTER TABLE public.course_lesson_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rubrics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.course_lesson_versions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.rubrics FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.course_lesson_versions TO postgres, service_role;
GRANT ALL ON TABLE public.rubrics TO postgres, service_role;
GRANT SELECT ON TABLE public.course_lesson_versions TO authenticated;

-- Policies (production pg_policies, verbatim expressions).
DROP POLICY IF EXISTS lesson_versions_read ON public.course_lesson_versions;
CREATE POLICY lesson_versions_read ON public.course_lesson_versions FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'staff'::text, 'instructor'::text]))))));

DROP POLICY IF EXISTS require_privileged_aal2 ON public.course_lesson_versions;
CREATE POLICY require_privileged_aal2 ON public.course_lesson_versions AS RESTRICTIVE FOR ALL TO authenticated USING (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied)) WITH CHECK (( SELECT security_private.privileged_session_mfa_satisfied() AS privileged_session_mfa_satisfied));

DROP POLICY IF EXISTS admins_manage_rubrics ON public.rubrics;
CREATE POLICY admins_manage_rubrics ON public.rubrics FOR ALL TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = ANY (ARRAY['admin'::text, 'super_admin'::text]))))));

DROP POLICY IF EXISTS instructors_read_rubrics ON public.rubrics;
CREATE POLICY instructors_read_rubrics ON public.rubrics FOR SELECT TO PUBLIC USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = ANY (ARRAY['instructor'::text, 'admin'::text, 'super_admin'::text, 'staff'::text]))))));

-- The two foreign keys this staging exists for (production names and
-- definitions, pg_get_constraintdef on course_lessons, production).
ALTER TABLE public.course_lessons DROP CONSTRAINT IF EXISTS course_lessons_previous_version_fk;
ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_previous_version_fk FOREIGN KEY (previous_version_id) REFERENCES public.course_lesson_versions(id) ON DELETE SET NULL;

ALTER TABLE public.course_lessons DROP CONSTRAINT IF EXISTS course_lessons_rubric_id_fkey;
ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_rubric_id_fkey FOREIGN KEY (rubric_id) REFERENCES public.rubrics(id) ON DELETE SET NULL;

DO $verify$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='course_lesson_versions') <> 22
     OR (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='rubrics') <> 7
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='course_lesson_versions_pkey')
        IS DISTINCT FROM 'PRIMARY KEY (id)'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='course_lesson_versions_lesson_id_version_key')
        IS DISTINCT FROM 'UNIQUE (lesson_id, version)'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='course_lesson_versions_lesson_id_fkey')
        IS DISTINCT FROM 'FOREIGN KEY (lesson_id) REFERENCES course_lessons(id) ON DELETE CASCADE'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='course_lesson_versions_published_by_fkey')
        IS DISTINCT FROM 'FOREIGN KEY (published_by) REFERENCES auth.users(id)'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='rubrics_pkey')
        IS DISTINCT FROM 'PRIMARY KEY (id)'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='rubrics_passing_threshold_check')
        IS DISTINCT FROM 'CHECK (((passing_threshold >= 0) AND (passing_threshold <= 100)))'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='course_lessons_previous_version_fk')
        IS DISTINCT FROM 'FOREIGN KEY (previous_version_id) REFERENCES course_lesson_versions(id) ON DELETE SET NULL'
     OR (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='course_lessons_rubric_id_fkey')
        IS DISTINCT FROM 'FOREIGN KEY (rubric_id) REFERENCES rubrics(id) ON DELETE SET NULL'
     OR (SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='idx_course_lesson_versions_lesson_id')
        IS DISTINCT FROM 'CREATE INDEX idx_course_lesson_versions_lesson_id ON public.course_lesson_versions USING btree (lesson_id, version DESC)'
     OR (SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='idx_fk_course_lesson_versions_a650595879a2')
        IS DISTINCT FROM 'CREATE INDEX idx_fk_course_lesson_versions_a650595879a2 ON public.course_lesson_versions USING btree (published_by)'
     OR (SELECT relacl::text FROM pg_class WHERE oid='public.course_lesson_versions'::regclass)
        IS DISTINCT FROM '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=r/postgres}'
     OR (SELECT relacl::text FROM pg_class WHERE oid='public.rubrics'::regclass)
        IS DISTINCT FROM '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres}'
     OR NOT (SELECT relrowsecurity AND NOT relforcerowsecurity FROM pg_class WHERE oid='public.course_lesson_versions'::regclass)
     OR NOT (SELECT relrowsecurity AND NOT relforcerowsecurity FROM pg_class WHERE oid='public.rubrics'::regclass)
     OR (SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename IN ('course_lesson_versions','rubrics')) <> 4 THEN
    RAISE EXCEPTION 'QA FK-target parity: verification failed';
  END IF;
END
$verify$;
NOTIFY pgrst, 'reload schema';
