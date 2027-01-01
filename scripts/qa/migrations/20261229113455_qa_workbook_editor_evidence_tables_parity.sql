-- Isolated QA only. Workbook-editor surface: release-evidence tables
-- parity for project isdgjcdabhxxozarmxta. Companion to
-- 20261229113221 (qa_workbook_editor_trigger_parity): the staged
-- private.workbook_editor_lesson_state() guard reads four evidence
-- tables in its release branch -- public.ultimate_course_builds,
-- public.ultimate_lesson_builds, public.ultimate_learner_test_evidence,
-- public.video_jobs. Three were absent from QA entirely, and QA's
-- ultimate_course_builds lacked columns the guard references
-- (course_id above all), so the guard branch could not execute in QA at
-- all (42P01/42703 instead of the production verdict). This file stages
-- the missing environment, captured verbatim from production
-- (cuxzzpsyufcewtmicszk, 2026-12-29: information_schema columns,
-- pg_get_constraintdef, pg_indexes, pg_policies, relacl):
--   ultimate_lesson_builds          9 cols, 4 constraints, 3 indexes
--   ultimate_learner_test_evidence 7 cols, 2 constraints, 2 indexes
--   video_jobs                     40 cols, 9 constraints, 11 indexes,
--                                  1 policy (admin_full_access)
-- All three are created empty, as QA staging intends; RLS enabled (not
-- forced), grants postgres + service_role full, matching production.
-- The three tables' own production triggers (video_jobs:
-- cap_video_job_render_lease, trg_prevent_cancelled_cosmetology_video_retry,
-- trg_video_jobs_updated_at) belong to the video-pipeline surface and
-- are NOT staged here; the workbook-editor guard only SELECTs from
-- these tables. They are named as remaining differences in the report.
-- ultimate_course_builds judgment call, stated openly: QA's table is
-- POPULATED (129 rows of real QA build history) in an older shape. This
-- file adds only the three columns the guard needs and the table lacks
-- -- course_id (added NULLABLE with production's FK: the 129 existing
-- rows record no course, and no truthful backfill exists; production's
-- column is NOT NULL for new writes), current_step (exact production
-- shape), created_at (exact production shape incl. DEFAULT now()).
-- The populated table's other drift is NOT forced and is named as
-- remaining: status/updated_at nullability (3 rows hold NULL status),
-- the missing status_check constraint, the missing
-- ultimate_guard_build_delete trigger, an extra anon SELECT grant, and
-- QA's extra ci_synthetic_build SELECT policy (production has no
-- policies on this table).
-- Do not replay into production; production already holds all of this.
-- Apply after 20261229113221 (qa_workbook_editor_trigger_parity).
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref='isdgjcdabhxxozarmxta') THEN RAISE EXCEPTION 'QA identity mismatch'; END IF; END $$;

-- ultimate_lesson_builds (verbatim production shape).
CREATE TABLE IF NOT EXISTS public.ultimate_lesson_builds (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  build_id uuid NOT NULL,
  lesson_key text NOT NULL,
  competency_id text NOT NULL,
  status text NOT NULL DEFAULT 'running'::text,
  artifacts jsonb NOT NULL DEFAULT '{}'::jsonb,
  findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ultimate_lesson_builds_pkey PRIMARY KEY (id),
  CONSTRAINT ultimate_lesson_builds_build_id_fkey FOREIGN KEY (build_id) REFERENCES public.ultimate_course_builds(id) ON DELETE CASCADE,
  CONSTRAINT ultimate_lesson_builds_build_id_lesson_key_key UNIQUE (build_id, lesson_key),
  CONSTRAINT ultimate_lesson_builds_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'built'::text, 'built_with_findings'::text, 'failed'::text])))
);
CREATE INDEX IF NOT EXISTS ultimate_lesson_builds_build_idx ON public.ultimate_lesson_builds USING btree (build_id);

-- ultimate_learner_test_evidence (verbatim production shape).
CREATE TABLE IF NOT EXISTS public.ultimate_learner_test_evidence (
  id uuid NOT NULL,
  lesson_build_id uuid NOT NULL,
  artifact_hash text NOT NULL,
  media_sha256 text NOT NULL,
  evidence jsonb NOT NULL,
  signature text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ultimate_learner_test_evidence_pkey PRIMARY KEY (id),
  CONSTRAINT ultimate_learner_test_evidence_lesson_build_id_fkey FOREIGN KEY (lesson_build_id) REFERENCES public.ultimate_lesson_builds(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_fk_ultimate_learner_test_evidence_8f541c1213 ON public.ultimate_learner_test_evidence USING btree (lesson_build_id);

-- video_jobs (verbatim production shape).
CREATE TABLE IF NOT EXISTS public.video_jobs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  lesson_id uuid NOT NULL,
  course_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued'::text,
  video_url text,
  audio_url text,
  error_message text,
  scene_count integer,
  duration_seconds integer,
  lesson_title text NOT NULL,
  script text,
  bullet_points jsonb DEFAULT '[]'::jsonb,
  scene_data jsonb,
  queued_at timestamp with time zone NOT NULL DEFAULT now(),
  started_at timestamp with time zone,
  completed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  provider text NOT NULL DEFAULT 'heygen'::text,
  provider_job_id text,
  thumbnail_url text,
  asset_kind text NOT NULL DEFAULT 'lesson'::text,
  asset_key text,
  retry_count integer NOT NULL DEFAULT 0,
  last_provider text,
  last_provider_model text,
  last_failure_at timestamp with time zone,
  review_status text NOT NULL DEFAULT 'not_ready'::text,
  previous_video_url text,
  reviewed_by uuid,
  reviewed_at timestamp with time zone,
  review_notes text,
  quality_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  procedure_schema jsonb NOT NULL DEFAULT '{}'::jsonb,
  lease_token uuid,
  lease_expires_at timestamp with time zone,
  heartbeat_at timestamp with time zone,
  failure_class text,
  next_retry_at timestamp with time zone,
  dead_lettered_at timestamp with time zone,
  CONSTRAINT video_jobs_pkey PRIMARY KEY (id),
  CONSTRAINT video_jobs_asset_kind_check CHECK ((asset_kind = ANY (ARRAY['lesson'::text, 'microclip'::text]))),
  CONSTRAINT video_jobs_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE,
  CONSTRAINT video_jobs_failure_class_check CHECK (((failure_class IS NULL) OR (failure_class = ANY (ARRAY['transient'::text, 'configuration'::text, 'authorization'::text, 'storage'::text, 'renderer'::text, 'quality'::text, 'content'::text, 'not_found'::text, 'retry_exhausted'::text, 'unknown'::text])))),
  CONSTRAINT video_jobs_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES public.course_lessons(id) ON DELETE CASCADE,
  CONSTRAINT video_jobs_retry_count_nonnegative CHECK ((retry_count >= 0)),
  CONSTRAINT video_jobs_review_status_check CHECK ((review_status = ANY (ARRAY['not_ready'::text, 'pending_review'::text, 'approved'::text, 'rejected'::text]))),
  CONSTRAINT video_jobs_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT video_jobs_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'queued'::text, 'rendering'::text, 'complete'::text, 'failed'::text])))
);
CREATE INDEX IF NOT EXISTS idx_fk_video_jobs_19f8c57749c0 ON public.video_jobs USING btree (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_video_jobs_claimable ON public.video_jobs USING btree (status, next_retry_at, queued_at, id) WHERE ((status = 'queued'::text) AND (dead_lettered_at IS NULL));
CREATE INDEX IF NOT EXISTS idx_video_jobs_course_id_v2 ON public.video_jobs USING btree (course_id);
CREATE INDEX IF NOT EXISTS idx_video_jobs_course_status_priority ON public.video_jobs USING btree (course_id, status, asset_kind, queued_at, id);
CREATE INDEX IF NOT EXISTS idx_video_jobs_expired_lease ON public.video_jobs USING btree (lease_expires_at, id) WHERE (status = 'rendering'::text);
CREATE INDEX IF NOT EXISTS idx_video_jobs_lesson_asset ON public.video_jobs USING btree (lesson_id, asset_kind, asset_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_video_jobs_lesson_id_v2 ON public.video_jobs USING btree (lesson_id);
CREATE INDEX IF NOT EXISTS idx_video_jobs_status_v2 ON public.video_jobs USING btree (status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_video_jobs_active_asset ON public.video_jobs USING btree (lesson_id, asset_kind, COALESCE(asset_key, ''::text)) WHERE (status = ANY (ARRAY['queued'::text, 'rendering'::text]));
CREATE UNIQUE INDEX IF NOT EXISTS uq_video_jobs_canonical_asset ON public.video_jobs USING btree (course_id, lesson_id, COALESCE(asset_kind, 'lesson'::text), COALESCE(asset_key, ''::text));

-- RLS + grants, matching production (RLS on, not forced; postgres and
-- service_role full; nothing for PUBLIC/anon/authenticated).
ALTER TABLE public.ultimate_lesson_builds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ultimate_learner_test_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.video_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ultimate_lesson_builds FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ultimate_learner_test_evidence FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.video_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ultimate_lesson_builds TO service_role;
GRANT ALL ON TABLE public.ultimate_learner_test_evidence TO service_role;
GRANT ALL ON TABLE public.video_jobs TO service_role;

-- video_jobs' one production policy (verbatim semantics).
DROP POLICY IF EXISTS admin_full_access ON public.video_jobs;
CREATE POLICY admin_full_access ON public.video_jobs FOR ALL USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = ( SELECT auth.uid() AS uid)) AND (profiles.role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'staff'::text]))))));

-- ultimate_course_builds: add the columns the guard references (see
-- header for the course_id nullability judgment call).
ALTER TABLE public.ultimate_course_builds ADD COLUMN IF NOT EXISTS course_id uuid;
ALTER TABLE public.ultimate_course_builds ADD COLUMN IF NOT EXISTS current_step text;
ALTER TABLE public.ultimate_course_builds ADD COLUMN IF NOT EXISTS created_at timestamp with time zone NOT NULL DEFAULT now();
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ultimate_course_builds_course_fk') THEN
    ALTER TABLE public.ultimate_course_builds
      ADD CONSTRAINT ultimate_course_builds_course_fk FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE RESTRICT;
  END IF;
END $$;

DO $verify$
BEGIN
  IF (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'
        AND table_name IN ('ultimate_lesson_builds', 'ultimate_learner_test_evidence', 'video_jobs')) <> 3
     OR (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ultimate_lesson_builds') <> 9
     OR (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ultimate_learner_test_evidence') <> 7
     OR (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'video_jobs') <> 40
     OR (SELECT count(*) FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname IN ('ultimate_lesson_builds', 'ultimate_learner_test_evidence', 'video_jobs')) <> 15
     OR (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public'
          AND tablename IN ('ultimate_lesson_builds', 'ultimate_learner_test_evidence', 'video_jobs')) <> 16
     OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'video_jobs') <> 1
     OR (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
          AND table_name = 'ultimate_course_builds'
          AND column_name IN ('course_id', 'current_step', 'created_at')) <> 3
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ultimate_course_builds_course_fk') THEN
    RAISE EXCEPTION 'QA workbook-editor evidence tables parity: verification failed';
  END IF;
END
$verify$;
NOTIFY pgrst, 'reload schema';
