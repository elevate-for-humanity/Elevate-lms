-- Isolated QA only. Workbook-editor surface: constraint parity for
-- project isdgjcdabhxxozarmxta. Companion to 20261229113221 (triggers)
-- and 20261229113455 (evidence tables). A full constraint diff of the
-- surface tables (course_lessons, digital_workbooks,
-- digital_workbook_sections) against production (cuxzzpsyufcewtmicszk,
-- pg_get_constraintdef, 2026-12-29) found drift in the exact vocabulary
-- and write path the workbook-editor triggers govern. This file aligns
-- only that subset; every change was census-proven data-safe in QA
-- before landing (counts in the report):
--   * course_lessons_media_quality_status_check -- QA forbade
--     'approved', the value the release guard REQUIRES all releasing
--     lessons to hold; production allows
--     unverified/pending/approved/rejected. All 19 QA lessons hold
--     'unverified', valid under both definitions.
--   * course_lessons_video_status_check -- QA allowed an extra
--     'published' the production guard vocabulary does not have; no QA
--     lesson holds it.
--   * course_lessons_video_job_id_fkey -- missing in QA; production
--     links the guard's video_jobs join column. No QA lesson references
--     a video job yet, and video_jobs is now staged (20261229113455).
--   * digital_workbook_sections_prompts_check and
--     digital_workbook_sections_section_number_check -- missing in QA;
--     production requires every section (the rows whose writes fire
--     track_workbook_editor_lesson) to carry exactly 3 prompts and a
--     positive section_number. All 77 QA sections already comply.
--   * FK delete behavior on the surface's own tables: QA cascaded
--     deletes production does not (sections.lesson_id,
--     sections.workbook_id, workbooks.program_id were ON DELETE
--     CASCADE in QA, plain NO ACTION in production). Re-created with
--     production semantics; the FK columns/targets are unchanged and
--     existing rows already satisfy them.
-- Deliberately NOT touched here (named as remaining differences in the
-- report): the lesson-authoring vocabulary checks that differ
-- (delivery_method, evidence_type, generation_status, hour_category,
-- media_origin -- other surfaces' columns, never read by the
-- workbook-editor triggers or guard), the two FKs whose target tables
-- are not staged in QA at all (course_lessons_previous_version_fk ->
-- course_lesson_versions, course_lessons_rubric_id_fkey -> rubrics),
-- and QA's extra UNIQUE (course_id, slug) on course_lessons, under
-- which QA is stricter than production.
-- Do not replay into production; production already holds all of this.
-- Apply after 20261229113455 (qa_workbook_editor_evidence_tables_parity).
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref='isdgjcdabhxxozarmxta') THEN RAISE EXCEPTION 'QA identity mismatch'; END IF; END $$;

-- Check constraints: replace with production's definitions verbatim.
ALTER TABLE public.course_lessons DROP CONSTRAINT IF EXISTS course_lessons_media_quality_status_check;
ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_media_quality_status_check CHECK ((media_quality_status = ANY (ARRAY['unverified'::text, 'pending'::text, 'approved'::text, 'rejected'::text])));

ALTER TABLE public.course_lessons DROP CONSTRAINT IF EXISTS course_lessons_video_status_check;
ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_video_status_check CHECK ((video_status = ANY (ARRAY['pending'::text, 'queued'::text, 'rendering'::text, 'complete'::text, 'failed'::text])));

-- Missing FK on the guard's join column (production name and semantics).
ALTER TABLE public.course_lessons DROP CONSTRAINT IF EXISTS course_lessons_video_job_id_fkey;
ALTER TABLE public.course_lessons ADD CONSTRAINT course_lessons_video_job_id_fkey FOREIGN KEY (video_job_id) REFERENCES public.video_jobs(id) ON DELETE SET NULL;

-- Missing checks on the trigger's own table.
ALTER TABLE public.digital_workbook_sections DROP CONSTRAINT IF EXISTS digital_workbook_sections_prompts_check;
ALTER TABLE public.digital_workbook_sections ADD CONSTRAINT digital_workbook_sections_prompts_check CHECK (((jsonb_typeof(prompts) = 'array'::text) AND (jsonb_array_length(prompts) = 3)));

ALTER TABLE public.digital_workbook_sections DROP CONSTRAINT IF EXISTS digital_workbook_sections_section_number_check;
ALTER TABLE public.digital_workbook_sections ADD CONSTRAINT digital_workbook_sections_section_number_check CHECK ((section_number > 0));

-- FK delete behavior on the surface's tables: production semantics.
ALTER TABLE public.digital_workbook_sections DROP CONSTRAINT IF EXISTS digital_workbook_sections_lesson_id_fkey;
ALTER TABLE public.digital_workbook_sections ADD CONSTRAINT digital_workbook_sections_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES public.course_lessons(id);

ALTER TABLE public.digital_workbook_sections DROP CONSTRAINT IF EXISTS digital_workbook_sections_workbook_id_fkey;
ALTER TABLE public.digital_workbook_sections ADD CONSTRAINT digital_workbook_sections_workbook_id_fkey FOREIGN KEY (workbook_id) REFERENCES public.digital_workbooks(id);

ALTER TABLE public.digital_workbooks DROP CONSTRAINT IF EXISTS digital_workbooks_program_id_fkey;
ALTER TABLE public.digital_workbooks ADD CONSTRAINT digital_workbooks_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.programs(id);

DO $verify$
BEGIN
  IF (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
        WHERE c.relname = 'course_lessons' AND con.conname = 'course_lessons_media_quality_status_check')
       IS DISTINCT FROM 'CHECK ((media_quality_status = ANY (ARRAY[''unverified''::text, ''pending''::text, ''approved''::text, ''rejected''::text])))'
     OR (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
          WHERE c.relname = 'course_lessons' AND con.conname = 'course_lessons_video_status_check')
        IS DISTINCT FROM 'CHECK ((video_status = ANY (ARRAY[''pending''::text, ''queued''::text, ''rendering''::text, ''complete''::text, ''failed''::text])))'
     OR (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
          WHERE c.relname = 'course_lessons' AND con.conname = 'course_lessons_video_job_id_fkey')
        IS DISTINCT FROM 'FOREIGN KEY (video_job_id) REFERENCES video_jobs(id) ON DELETE SET NULL'
     OR (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
          WHERE c.relname = 'digital_workbook_sections' AND con.conname = 'digital_workbook_sections_prompts_check')
        IS DISTINCT FROM 'CHECK (((jsonb_typeof(prompts) = ''array''::text) AND (jsonb_array_length(prompts) = 3)))'
     OR (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
          WHERE c.relname = 'digital_workbook_sections' AND con.conname = 'digital_workbook_sections_section_number_check')
        IS DISTINCT FROM 'CHECK ((section_number > 0))'
     OR (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
          WHERE c.relname = 'digital_workbook_sections' AND con.conname = 'digital_workbook_sections_lesson_id_fkey')
        IS DISTINCT FROM 'FOREIGN KEY (lesson_id) REFERENCES course_lessons(id)'
     OR (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
          WHERE c.relname = 'digital_workbook_sections' AND con.conname = 'digital_workbook_sections_workbook_id_fkey')
        IS DISTINCT FROM 'FOREIGN KEY (workbook_id) REFERENCES digital_workbooks(id)'
     OR (SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
          WHERE c.relname = 'digital_workbooks' AND con.conname = 'digital_workbooks_program_id_fkey')
        IS DISTINCT FROM 'FOREIGN KEY (program_id) REFERENCES programs(id)' THEN
    RAISE EXCEPTION 'QA workbook-editor surface constraint parity: verification failed';
  END IF;
END
$verify$;
NOTIFY pgrst, 'reload schema';
