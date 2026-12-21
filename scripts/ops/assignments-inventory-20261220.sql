-- =====================================================================
-- Assignments inventory — Teaching Phase 2, Item 4 (2026-12-20)
-- READ-ONLY: a single SELECT. No INSERT / UPDATE / DELETE / DDL.
--
-- Purpose: list every LIVE course (status = 'published' AND is_active),
-- how many lessons and assignment rows it carries, how many of its
-- lessons already contain authored deliverable material a backfill
-- assignment could be derived from, and whether it lacks assignments
-- entirely (the gap lib/lms/course-completeness.ts defines as
-- "No assignments").
--
-- Run it: Supabase Dashboard → SQL Editor → paste this whole file →
-- Run. Export the result (CSV) and hand it back; the rows with
-- lacks_assignments = true are the backfill candidate list for
-- assignments-backfill-proposal-2026-12-20.md.
--
-- Schema provenance (every table/column checked against
-- supabase/migrations in this repo):
--   courses        20260402000006_canonical_curriculum.sql
--                  (id, program_id, slug, title, status [enum
--                  course_status: draft/published/archived], is_active,
--                  published_at, created_at, updated_at)
--   programs       20260227000003_schema_governance_baseline.sql
--                  (id, title)
--   course_lessons 20260402000006_canonical_curriculum.sql
--                  (id, course_id, title, lesson_type [enum lesson_type:
--                  lesson/quiz/checkpoint/lab/assignment/exam/
--                  certification], order_index, content)
--                  + 20260826023000_course_lessons_runtime_contract.sql
--                  (status, is_published, content_json jsonb)
--   assignments    20260227000004_schema_governance_baseline_batch2.sql
--                  (id, course_id, lesson_id, title, ...)
--                  + 20260901224636 (points_possible) — not used here.
--
-- "Live/published" mirrors the completeness report's definition
-- (lib/admin/course-completeness-report.ts: isPublished <=>
-- status = 'published') AND the courses.is_active flag, so a published
-- but deactivated course is not counted as live.
--
-- Deliverable-lesson signals (deliverable_lesson_count) — each is a
-- place authored material already asks the learner to PRODUCE
-- something, i.e. a derivation source for a backfill assignment:
--   1. lesson_type IN ('lab','assignment')
--      — the lesson_type enum's own deliverable types
--        (20260402000006_canonical_curriculum.sql).
--   2. content_json -> 'experience' -> 'practicalTask' is a JSON object
--      — the authored practical task; lib/lms/course-practical-policy.ts
--        reads exactly this path
--        (lesson.content_json?.experience?.practicalTask).
--   3. content_json -> 'experience' -> 'exercises' is a non-empty array
--      — authored exercises compiled into the lesson experience
--        (lib/course-factory/persisted-authored-upgrade.ts maps
--        compiled.experience.exercises / .practicalTask into lessons).
-- A lesson matching ANY signal counts once.
-- =====================================================================

SELECT
  c.id AS course_id,
  c.title AS course_title,
  c.slug AS course_slug,
  p.title AS program_title,
  c.program_id AS program_id,
  c.status::text AS status,
  c.is_active AS is_active,
  (c.status = 'published' AND c.is_active) AS is_live,
  c.published_at AS published_at,
  COUNT(DISTINCT l.id) AS lesson_count,
  COUNT(DISTINCT l.id) FILTER (WHERE l.is_published) AS published_lesson_count,
  COUNT(DISTINCT a.id) AS assignment_count,
  COUNT(DISTINCT a.id) FILTER (WHERE a.lesson_id IS NOT NULL) AS lesson_linked_assignment_count,
  COUNT(DISTINCT a.id) FILTER (WHERE a.lesson_id IS NULL) AS course_level_assignment_count,
  COUNT(DISTINCT l.id) FILTER (
    WHERE l.lesson_type IN ('lab', 'assignment')
       OR jsonb_typeof(l.content_json -> 'experience' -> 'practicalTask') = 'object'
       OR (
            jsonb_typeof(l.content_json -> 'experience' -> 'exercises') = 'array'
            AND jsonb_array_length(l.content_json -> 'experience' -> 'exercises') > 0
          )
  ) AS deliverable_lesson_count,
  (COUNT(DISTINCT a.id) = 0) AS lacks_assignments
FROM public.courses c
LEFT JOIN public.programs p
  ON p.id = c.program_id
LEFT JOIN public.course_lessons l
  ON l.course_id = c.id
LEFT JOIN public.assignments a
  ON a.course_id = c.id
WHERE c.status = 'published'
  AND c.is_active
GROUP BY
  c.id, c.title, c.slug, p.title, c.program_id,
  c.status, c.is_active, c.published_at
ORDER BY lacks_assignments DESC, program_title NULLS LAST, course_title;
