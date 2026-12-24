-- Lesson completion threshold recompute (owner ruling, Dec 24, 2026).
--
-- A lesson watched effectively in full (>= 95% measured watch progress)
-- counts COMPLETE. Rows in learner_video_progress could sit at 95-100%
-- forever with completed = false when the player's own flag never flipped
-- (exhibit: a 340.9 / 343 second watch, 99.4%, with the lesson's in-video
-- check questions unattempted). This function is the SYSTEM recomputing
-- those records itself — no hand edit of any student's row. It only ever
-- flips completed false -> true at or above the threshold; it never
-- un-completes a row and never touches rows below the threshold.
CREATE OR REPLACE FUNCTION public.recompute_video_effective_completions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  affected integer;
BEGIN
  UPDATE public.learner_video_progress
  SET completed = true,
      completed_at = COALESCE(completed_at, updated_at),
      updated_at = now()
  WHERE completed IS DISTINCT FROM true
    AND progress_percent >= 95;
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$$;

REVOKE ALL ON FUNCTION public.recompute_video_effective_completions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recompute_video_effective_completions() TO service_role;

COMMENT ON FUNCTION public.recompute_video_effective_completions() IS
  'Owner ruling Dec 24, 2026: a lesson watched >=95% counts complete. Flips learner_video_progress.completed to true for rows at/above the threshold whose player flag never flipped. Idempotent.';
