-- Lesson completion threshold recompute (owner ruling, Dec 24, 2026) —
-- the lesson_progress leg.
--
-- A lesson watched effectively in full counts COMPLETE. The canonical
-- evidence row is lesson_progress: the watch-evidence rollup
-- (20261208121534) caps its progress_percent at 99 and always writes
-- completed = false, so a fully-watched lesson can never complete from
-- watching alone. Exhibit: user a9386633 (Kimberly Pritchett), lesson
-- 596f61b6 — progress_percent 99, progress_seconds 340.903 against a
-- 342.433-second timeline (99.49%), completed = false, while the same
-- lesson's learner_video_progress row read 0%.
--
-- This function is the SYSTEM recomputing affected records itself — no
-- hand edit of any student's row. A row is promoted only when ALL hold:
--   * lesson_progress.completed is not true and progress_percent >= 98
--   * progress_seconds >= 98% of the lesson's real duration (authored
--     timeline scenes, film durationSeconds, or the learner's own
--     recorded playback-event duration — percent alone is not evidence)
--   * the database checkpoint gate would allow the completion (prior
--     module checkpoint passed, or none exists) — the same predicate
--     public.enforce_lesson_progress_checkpoint_gate() enforces.
-- Promotion mirrors recordStepCompletion: lesson_progress completed =
-- true, progress_percent = 100, and the learner_video_progress row is
-- repaired to agree (completed = true with the watched percent). The
-- existing triggers (enrollment progress sync, module unlock, certificate
-- check) fire as they would for a route completion. Scored quiz /
-- checkpoint / exam lessons are untouched by this function — their
-- passing-score gate lives in the completion route and in
-- checkpoint_scores, not in watch evidence.
CREATE OR REPLACE FUNCTION public.recompute_lesson_effective_completions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  affected integer;
BEGIN
  -- Repair the split evidence first so both tables agree.
  INSERT INTO public.learner_video_progress
    (user_id, course_id, lesson_id, progress_percent, last_position_seconds, completed, completed_at, updated_at)
  SELECT lp.user_id, lp.course_id, lp.lesson_id, lp.progress_percent,
         lp.progress_seconds, true, now(), now()
  FROM public.lesson_progress lp
  JOIN public.course_lessons cl ON cl.id = lp.lesson_id
  LEFT JOIN public.course_modules cm ON cm.id = cl.module_id
  WHERE lp.completed IS DISTINCT FROM true
    AND lp.progress_percent >= 98
    AND lp.progress_seconds >= 0.98 * COALESCE(
      (SELECT max((s->>'endTime')::numeric)
         FROM jsonb_array_elements(COALESCE(cl.content_json->'experience'->'instructionalTimeline'->'scenes', '[]'::jsonb)) s),
      NULLIF(cl.content_json->'film'->>'durationSeconds', '')::numeric,
      (SELECT max(vpe.duration) FROM public.video_playback_events vpe
        WHERE vpe.user_id = lp.user_id AND vpe.video_id = lp.lesson_id::text)
    )
    AND (
      cm.order_index IS NULL OR cm.order_index <= 1
      OR NOT EXISTS (
        SELECT 1 FROM public.course_lessons pl
        JOIN public.course_modules pm ON pm.id = pl.module_id
        WHERE pm.course_id = lp.course_id AND pm.order_index = cm.order_index - 1
          AND pl.lesson_type IN ('checkpoint', 'exam')
      )
      OR EXISTS (
        SELECT 1 FROM public.checkpoint_scores cs
        JOIN public.course_lessons pl ON pl.id = cs.lesson_id
        JOIN public.course_modules pm ON pm.id = pl.module_id
        WHERE cs.user_id = lp.user_id AND cs.passed = true
          AND pm.course_id = lp.course_id AND pm.order_index = cm.order_index - 1
          AND pl.lesson_type IN ('checkpoint', 'exam')
      )
    )
  ON CONFLICT (user_id, lesson_id) DO UPDATE
    SET progress_percent = GREATEST(public.learner_video_progress.progress_percent, EXCLUDED.progress_percent),
        last_position_seconds = GREATEST(public.learner_video_progress.last_position_seconds, EXCLUDED.last_position_seconds),
        completed = true,
        completed_at = COALESCE(public.learner_video_progress.completed_at, EXCLUDED.completed_at),
        updated_at = now();

  UPDATE public.lesson_progress lp
  SET completed = true,
      completed_at = now(),
      progress_percent = 100,
      updated_at = now()
  FROM public.course_lessons cl
  LEFT JOIN public.course_modules cm ON cm.id = cl.module_id
  WHERE cl.id = lp.lesson_id
    AND lp.completed IS DISTINCT FROM true
    AND lp.progress_percent >= 98
    AND lp.progress_seconds >= 0.98 * COALESCE(
      (SELECT max((s->>'endTime')::numeric)
         FROM jsonb_array_elements(COALESCE(cl.content_json->'experience'->'instructionalTimeline'->'scenes', '[]'::jsonb)) s),
      NULLIF(cl.content_json->'film'->>'durationSeconds', '')::numeric,
      (SELECT max(vpe.duration) FROM public.video_playback_events vpe
        WHERE vpe.user_id = lp.user_id AND vpe.video_id = lp.lesson_id::text)
    )
    AND (
      cm.order_index IS NULL OR cm.order_index <= 1
      OR NOT EXISTS (
        SELECT 1 FROM public.course_lessons pl
        JOIN public.course_modules pm ON pm.id = pl.module_id
        WHERE pm.course_id = lp.course_id AND pm.order_index = cm.order_index - 1
          AND pl.lesson_type IN ('checkpoint', 'exam')
      )
      OR EXISTS (
        SELECT 1 FROM public.checkpoint_scores cs
        JOIN public.course_lessons pl ON pl.id = cs.lesson_id
        JOIN public.course_modules pm ON pm.id = pl.module_id
        WHERE cs.user_id = lp.user_id AND cs.passed = true
          AND pm.course_id = lp.course_id AND pm.order_index = cm.order_index - 1
          AND pl.lesson_type IN ('checkpoint', 'exam')
      )
    );
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$$;

REVOKE ALL ON FUNCTION public.recompute_lesson_effective_completions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recompute_lesson_effective_completions() TO service_role;

COMMENT ON FUNCTION public.recompute_lesson_effective_completions() IS
  'Owner ruling Dec 24, 2026: a lesson watched effectively in full counts complete. Promotes lesson_progress rows at >=98% percent AND >=98% of real duration in watched seconds (checkpoint-gate predicate respected), repairing learner_video_progress to agree. Idempotent.';
