-- Replay guard (2027-01-02): production's standing constraint is this
-- list plus 'guided-practice' (added by 20261220220000) and two live
-- rows use it, so dropping the constraint and re-adding this file's
-- narrower check fails with 23514. The drop + re-add now runs only
-- when no existing row would violate this file's list; where none
-- would (a fresh replay at this file's position), the original
-- statements execute unchanged.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.interaction_progress
    WHERE interaction_type NOT IN ('knowledge-check','scenario','case-study','decision-tree','matching','drag-drop','simulation','practical','interactive-video','learning-object')
  ) THEN
    ALTER TABLE public.interaction_progress DROP CONSTRAINT IF EXISTS interaction_progress_interaction_type_check;
    ALTER TABLE public.interaction_progress ADD CONSTRAINT interaction_progress_interaction_type_check CHECK (
      interaction_type IN ('knowledge-check','scenario','case-study','decision-tree','matching','drag-drop','simulation','practical','interactive-video','learning-object')
    );
  END IF;
END $$;
COMMENT ON TABLE public.interaction_progress IS 'Per-learner Course Builder learning-object progress, scored attempts, retries and remediation targets.';
