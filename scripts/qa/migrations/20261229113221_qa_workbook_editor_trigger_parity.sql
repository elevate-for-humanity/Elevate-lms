-- Isolated QA only. Workbook-editor surface trigger parity for project
-- isdgjcdabhxxozarmxta. Stages the three production triggers on the
-- workbook-editor surface that 20261229062710 deliberately left unstaged
-- (its two called functions, private.workbook_editor_lesson_state and
-- private.track_workbook_editor_lesson, were installed by that migration
-- and are definition-identical to production). Captured verbatim from
-- production (cuxzzpsyufcewtmicszk, 2026-12-29) via pg_get_triggerdef:
--   course_lessons.workbook_editor_lesson_state
--     BEFORE INSERT OR UPDATE OF status, is_published
--     -> private.workbook_editor_lesson_state()  md5(prosrc) e8d7234c5df8f9ab2e967306b5525ece
--   digital_workbook_sections.track_workbook_editor_lesson
--     AFTER INSERT OR UPDATE OF workbook_id, lesson_id WHEN (new.lesson_id IS NOT NULL)
--     -> private.track_workbook_editor_lesson()  md5(prosrc) 32efc8415b0b6791bfba33a7b7fc5f96
--   digital_workbooks.track_activated_workbook_lessons
--     AFTER UPDATE OF is_active WHEN (new.is_active AND (old.is_active IS DISTINCT FROM true))
--     -> private.track_workbook_editor_lesson()  md5(prosrc) 32efc8415b0b6791bfba33a7b7fc5f96
-- Installing these triggers intentionally changes QA lesson-write
-- behavior to match production (draft lessons linked from an active
-- workbook, or carrying an ultimateDraft marker, promote to
-- in_production; releasing an in_production lesson to published without
-- the reviewed-build evidence raises
-- WORKBOOK_LESSON_RELEASE_EVIDENCE_REQUIRED). That behavior change is
-- the point of this staging: the workbook-editor surface test in QA must
-- run the way production runs.
-- Do not replay into production; production already holds all of this.
-- Apply after 20261229091224 (qa_hvac_practical_submissions_surface_parity).
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM private.qa_environment_identity WHERE project_ref='isdgjcdabhxxozarmxta') THEN RAISE EXCEPTION 'QA identity mismatch'; END IF; END $$;

-- The three production triggers, verbatim (pg_get_triggerdef, production).
-- DROP IF EXISTS first so the file replays cleanly.
DROP TRIGGER IF EXISTS workbook_editor_lesson_state ON public.course_lessons;
CREATE TRIGGER workbook_editor_lesson_state BEFORE INSERT OR UPDATE OF status, is_published ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION private.workbook_editor_lesson_state();

DROP TRIGGER IF EXISTS track_workbook_editor_lesson ON public.digital_workbook_sections;
CREATE TRIGGER track_workbook_editor_lesson AFTER INSERT OR UPDATE OF workbook_id, lesson_id ON public.digital_workbook_sections FOR EACH ROW WHEN ((new.lesson_id IS NOT NULL)) EXECUTE FUNCTION private.track_workbook_editor_lesson();

DROP TRIGGER IF EXISTS track_activated_workbook_lessons ON public.digital_workbooks;
CREATE TRIGGER track_activated_workbook_lessons AFTER UPDATE OF is_active ON public.digital_workbooks FOR EACH ROW WHEN ((new.is_active AND (old.is_active IS DISTINCT FROM true))) EXECUTE FUNCTION private.track_workbook_editor_lesson();

DO $verify$
BEGIN
  IF (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE NOT t.tgisinternal AND n.nspname = 'public'
         AND t.tgname IN ('workbook_editor_lesson_state',
                          'track_workbook_editor_lesson',
                          'track_activated_workbook_lessons')) <> 3
     OR (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE NOT t.tgisinternal AND c.relname = 'course_lessons'
            AND t.tgname = 'workbook_editor_lesson_state')
        IS DISTINCT FROM 'CREATE TRIGGER workbook_editor_lesson_state BEFORE INSERT OR UPDATE OF status, is_published ON public.course_lessons FOR EACH ROW EXECUTE FUNCTION private.workbook_editor_lesson_state()'
     OR (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE NOT t.tgisinternal AND c.relname = 'digital_workbook_sections'
            AND t.tgname = 'track_workbook_editor_lesson')
        IS DISTINCT FROM 'CREATE TRIGGER track_workbook_editor_lesson AFTER INSERT OR UPDATE OF workbook_id, lesson_id ON public.digital_workbook_sections FOR EACH ROW WHEN ((new.lesson_id IS NOT NULL)) EXECUTE FUNCTION private.track_workbook_editor_lesson()'
     OR (SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE NOT t.tgisinternal AND c.relname = 'digital_workbooks'
            AND t.tgname = 'track_activated_workbook_lessons')
        IS DISTINCT FROM 'CREATE TRIGGER track_activated_workbook_lessons AFTER UPDATE OF is_active ON public.digital_workbooks FOR EACH ROW WHEN ((new.is_active AND (old.is_active IS DISTINCT FROM true))) EXECUTE FUNCTION private.track_workbook_editor_lesson()'
     OR (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'private' AND p.proname = 'workbook_editor_lesson_state')
        IS DISTINCT FROM 'e8d7234c5df8f9ab2e967306b5525ece'
     OR (SELECT md5(prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'private' AND p.proname = 'track_workbook_editor_lesson')
        IS DISTINCT FROM '32efc8415b0b6791bfba33a7b7fc5f96' THEN
    RAISE EXCEPTION 'QA workbook-editor trigger parity: verification failed';
  END IF;
END
$verify$;
NOTIFY pgrst, 'reload schema';
