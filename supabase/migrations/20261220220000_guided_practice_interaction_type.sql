-- Guided practice (Teaching Phase 2, Item 1): allow in-lesson guided-practice
-- work to persist in interaction_progress alongside the existing interaction
-- types. Additive only: no existing rows, completions, positions, or saved
-- answers are altered, and no other table is touched.
--
-- The current CHECK constraint is named
-- interaction_progress_interaction_type_check: it was created inline by
-- 20260817101500_course_interaction_progress.sql and most recently replaced
-- by 20260915000001_learning_object_progress.sql, whose allowed list this
-- migration preserves in full and extends with 'guided-practice'.
--
-- Defensive / re-runnable: the constraint is dropped and recreated inside a
-- DO block that only runs when the table exists, so re-applying this file
-- leaves the schema in exactly the same state.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'interaction_progress'
  ) THEN
    ALTER TABLE public.interaction_progress
      DROP CONSTRAINT IF EXISTS interaction_progress_interaction_type_check;
    ALTER TABLE public.interaction_progress
      ADD CONSTRAINT interaction_progress_interaction_type_check CHECK (
        interaction_type IN (
          'knowledge-check',
          'scenario',
          'case-study',
          'decision-tree',
          'matching',
          'drag-drop',
          'simulation',
          'practical',
          'interactive-video',
          'learning-object',
          'guided-practice'
        )
      );
  END IF;
END $$;
