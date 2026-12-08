-- =============================================================================
-- Video progress rollup: learner_video_progress -> lesson_progress
--
-- Problem: the interactive video player persists watch progress only to
-- learner_video_progress (components/lms/InteractiveVideoPlayer.tsx,
-- saveProgress). Every progress surface reads lesson_progress instead:
-- the learner dashboard "Verified Course Progress"
-- (lib/learner/dashboard-loader.ts), the learner progress API and admin
-- analytics (lib/learner/progress-summary.ts), the LMS engine
-- (lib/lms/engine/progress.ts, completion.ts), course completion checks
-- (lib/course-completion.ts, lib/lms/completion-evaluator.ts), the admin
-- student page, and the DB trigger that maintains
-- program_enrollments.progress_percent. A learner who watches a video
-- lesson to completion therefore still shows 0 lessons / 0% everywhere,
-- and their enrollment progress_percent stays NULL.
--
-- Verified live case (2026-12-07): Crystal Simms had two
-- learner_video_progress rows at 100% / completed = true (2026-11-23) and
-- zero lesson_progress rows; her dashboard showed "Lessons complete 0",
-- "Course progress 0%", enrollment progress_percent NULL.
--
-- Fix: roll every learner_video_progress write through to lesson_progress
-- in the same transaction (AFTER trigger below), and backfill all existing
-- rows through the exact same sync function so nobody has to re-watch
-- anything. Because the rollup lives on the table, it covers every writer
-- of learner_video_progress, not just the current player component.
-- video_playback_events is untouched.
--
-- Semantics (unchanged): a video row with completed = true means the lesson
-- is complete (the player only sets it at >= 95% watched with every
-- in-video checkpoint complete). Partial rows roll up as in-progress
-- evidence. The rollup NEVER downgrades: an existing completion in
-- lesson_progress keeps its completed flag and its original completed_at;
-- percent / position / time fields only ever move up (GREATEST).
--
-- Gate safety: lesson_progress carries a BEFORE checkpoint-gate trigger
-- (trg_enforce_lesson_progress_checkpoint_gate) that can refuse a
-- completion write with SQLSTATE 23514 when the prior module's checkpoint
-- is unpassed. When it does, the rollup records the watch evidence as
-- in-progress instead of failing: the video player's own save must never
-- break because a downstream completion is gated. The gated completion
-- flow (/api/lessons/[lessonId]/complete) remains available, and any later
-- video progress save re-attempts the rollup once the gate is satisfied.
-- Any other unexpected error is downgraded to a WARNING for the same
-- reason: learner_video_progress is the source of truth and must not be
-- lost. The sync is idempotent and re-runnable (the backfill can be
-- re-executed safely to repair any warned rows).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.sync_lesson_progress_from_video_progress(
  p_user_id uuid,
  p_course_id uuid,
  p_lesson_id uuid,
  p_progress_percent integer,
  p_last_position_seconds numeric,
  p_completed boolean,
  p_completed_at timestamptz,
  p_source_updated_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_enrollment_id uuid;
  v_existing_completed boolean;
  v_position numeric := COALESCE(p_last_position_seconds, 0);
  v_completed_at timestamptz := COALESCE(p_completed_at, p_source_updated_at, now());
  v_updated_at timestamptz := COALESCE(p_source_updated_at, now());
BEGIN
  IF p_user_id IS NULL OR p_lesson_id IS NULL THEN
    RETURN;
  END IF;

  SELECT lp.completed
    INTO v_existing_completed
    FROM public.lesson_progress lp
   WHERE lp.user_id = p_user_id
     AND lp.lesson_id = p_lesson_id;

  -- Already complete in lesson_progress: refresh activity evidence only.
  -- This branch never touches completed / completed_at, so it can neither
  -- downgrade a completion nor trip the checkpoint gate.
  IF v_existing_completed IS TRUE THEN
    UPDATE public.lesson_progress lp
       SET progress_percent = 100,
           progress_seconds = GREATEST(COALESCE(lp.progress_seconds, 0), v_position),
           time_spent_seconds = GREATEST(COALESCE(lp.time_spent_seconds, 0), v_position),
           last_watched = GREATEST(lp.last_watched, v_updated_at),
           updated_at = GREATEST(lp.updated_at, v_updated_at)
     WHERE lp.user_id = p_user_id
       AND lp.lesson_id = p_lesson_id;
    RETURN;
  END IF;

  -- Resolve the enrollment once for new rows (best effort; mirrors the
  -- identity the completion engine writes alongside lesson_progress rows).
  SELECT pe.id
    INTO v_enrollment_id
    FROM public.program_enrollments pe
   WHERE (pe.user_id = p_user_id OR pe.student_id = p_user_id)
     AND pe.course_id = p_course_id
   ORDER BY pe.created_at DESC
   LIMIT 1;

  IF v_enrollment_id IS NULL THEN
    SELECT ce.id
      INTO v_enrollment_id
      FROM public.course_enrollments ce
     WHERE ce.student_id = p_user_id
       AND ce.course_id = p_course_id
     ORDER BY ce.created_at DESC
     LIMIT 1;
  END IF;

  IF COALESCE(p_completed, false) THEN
    BEGIN
      INSERT INTO public.lesson_progress (
        user_id, lesson_id, course_id, enrollment_id,
        completed, completed_at, progress_percent,
        progress_seconds, time_spent_seconds, last_watched,
        created_at, updated_at
      )
      VALUES (
        p_user_id, p_lesson_id, p_course_id, v_enrollment_id,
        true, v_completed_at, 100,
        v_position, v_position, v_updated_at,
        v_updated_at, v_updated_at
      )
      ON CONFLICT (user_id, lesson_id) DO UPDATE
         SET course_id = EXCLUDED.course_id,
             enrollment_id = COALESCE(public.lesson_progress.enrollment_id, EXCLUDED.enrollment_id),
             completed = true,
             completed_at = COALESCE(public.lesson_progress.completed_at, EXCLUDED.completed_at),
             progress_percent = 100,
             progress_seconds = GREATEST(COALESCE(public.lesson_progress.progress_seconds, 0), EXCLUDED.progress_seconds),
             time_spent_seconds = GREATEST(COALESCE(public.lesson_progress.time_spent_seconds, 0), EXCLUDED.time_spent_seconds),
             last_watched = GREATEST(public.lesson_progress.last_watched, EXCLUDED.last_watched),
             updated_at = GREATEST(public.lesson_progress.updated_at, EXCLUDED.updated_at);
      RETURN;
    EXCEPTION
      WHEN check_violation THEN
        -- Checkpoint gate refused the completion write. Fall through and
        -- record the watch evidence as in-progress instead.
        NULL;
    END;
  END IF;

  -- In-progress rollup (partial watch, or a gated completion). The
  -- OR / COALESCE guards keep this branch downgrade-proof even if a
  -- concurrent completion landed between the read above and this write.
  INSERT INTO public.lesson_progress (
    user_id, lesson_id, course_id, enrollment_id,
    completed, completed_at, progress_percent,
    progress_seconds, time_spent_seconds, last_watched,
    created_at, updated_at
  )
  VALUES (
    p_user_id, p_lesson_id, p_course_id, v_enrollment_id,
    false, NULL, LEAST(GREATEST(COALESCE(p_progress_percent, 0), 0), 100),
    v_position, v_position, v_updated_at,
    v_updated_at, v_updated_at
  )
  ON CONFLICT (user_id, lesson_id) DO UPDATE
     SET course_id = EXCLUDED.course_id,
         enrollment_id = COALESCE(public.lesson_progress.enrollment_id, EXCLUDED.enrollment_id),
         completed = public.lesson_progress.completed OR EXCLUDED.completed,
         completed_at = COALESCE(public.lesson_progress.completed_at, EXCLUDED.completed_at),
         progress_percent = CASE
           WHEN public.lesson_progress.completed THEN 100
           ELSE GREATEST(COALESCE(public.lesson_progress.progress_percent, 0), EXCLUDED.progress_percent)
         END,
         progress_seconds = GREATEST(COALESCE(public.lesson_progress.progress_seconds, 0), EXCLUDED.progress_seconds),
         time_spent_seconds = GREATEST(COALESCE(public.lesson_progress.time_spent_seconds, 0), EXCLUDED.time_spent_seconds),
         last_watched = GREATEST(public.lesson_progress.last_watched, EXCLUDED.last_watched),
         updated_at = GREATEST(public.lesson_progress.updated_at, EXCLUDED.updated_at);
EXCEPTION
  WHEN OTHERS THEN
    -- Evidence replication must never lose the video progress write itself
    -- (this function also runs inside the AFTER trigger on
    -- learner_video_progress). Surface and move on; re-running the backfill
    -- below repairs any skipped row.
    RAISE WARNING 'sync_lesson_progress_from_video_progress failed for user % lesson %: %',
      p_user_id, p_lesson_id, SQLERRM;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_lesson_progress_from_video_progress(
  uuid, uuid, uuid, integer, numeric, boolean, timestamptz, timestamptz
) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.trg_rollup_video_progress_to_lesson_progress()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.sync_lesson_progress_from_video_progress(
    NEW.user_id, NEW.course_id, NEW.lesson_id,
    NEW.progress_percent, NEW.last_position_seconds,
    NEW.completed, NEW.completed_at, NEW.updated_at
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trg_rollup_video_progress_to_lesson_progress() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_rollup_video_progress ON public.learner_video_progress;

CREATE TRIGGER trg_rollup_video_progress
  AFTER INSERT OR UPDATE OF progress_percent, last_position_seconds, completed, completed_at
  ON public.learner_video_progress
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_rollup_video_progress_to_lesson_progress();

-- ── Backfill ─────────────────────────────────────────────────────────────
-- Fold every existing learner_video_progress row into lesson_progress
-- through the exact same sync used by the live trigger. Idempotent:
-- re-running converges to the same rows and never un-completes anyone.
DO $$
DECLARE
  r record;
  v_processed integer := 0;
BEGIN
  FOR r IN
    SELECT user_id, course_id, lesson_id, progress_percent,
           last_position_seconds, completed, completed_at, updated_at
      FROM public.learner_video_progress
     ORDER BY updated_at ASC
  LOOP
    PERFORM public.sync_lesson_progress_from_video_progress(
      r.user_id, r.course_id, r.lesson_id, r.progress_percent,
      r.last_position_seconds, r.completed, r.completed_at, r.updated_at
    );
    v_processed := v_processed + 1;
  END LOOP;
  RAISE NOTICE 'video progress rollup backfill: processed % learner_video_progress rows', v_processed;
END;
$$;
