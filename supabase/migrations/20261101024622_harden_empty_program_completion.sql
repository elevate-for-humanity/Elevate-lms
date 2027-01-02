-- 20261101024622_harden_empty_program_completion: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

-- Close demonstrated empty-program certificate eligibility; preserve existing progress checks.
CREATE OR REPLACE FUNCTION public.is_program_completion_eligible_internal(p_user_id uuid, p_program_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_use_curriculum     boolean;
  v_missing_content    integer;
  v_missing_pass       integer;
BEGIN
  -- Fail closed: an absent program or an empty/unrecognized requirement set
  -- must never qualify a learner for a program completion certificate.
  IF p_user_id IS NULL OR p_program_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.programs WHERE id = p_program_id
  ) THEN RETURN false; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.curriculum_lessons
    WHERE program_id = p_program_id
      AND step_type::text IN ('lesson','lab','assignment','certification','checkpoint','exam')
  ) AND NOT EXISTS (
    SELECT 1 FROM public.course_lessons l
    JOIN public.courses c ON c.id = l.course_id
    WHERE c.program_id = p_program_id
      AND l.lesson_type::text IN ('lesson','lab','assignment','certification','checkpoint','exam')
  ) THEN RETURN false; END IF;

  -- Determine which table owns this program's lessons.
  -- curriculum_lessons has a direct program_id FK.
  -- course_lessons is joined via courses.program_id.
  SELECT EXISTS (
    SELECT 1 FROM public.curriculum_lessons WHERE program_id = p_program_id LIMIT 1
  ) INTO v_use_curriculum;

  IF v_use_curriculum THEN
    -- ── curriculum_lessons path (HVAC + legacy) ──────────────────────────────

    SELECT COUNT(*)
    INTO v_missing_content
    FROM public.curriculum_lessons cl
    WHERE cl.program_id = p_program_id
      AND cl.step_type::text IN ('lesson', 'lab', 'assignment', 'certification')
      AND NOT EXISTS (
        SELECT 1 FROM public.lesson_progress lp
        WHERE lp.user_id   = p_user_id
          AND lp.lesson_id = cl.id
          AND (COALESCE(lp.completed, false) = true OR lp.completed_at IS NOT NULL)
      );

    IF v_missing_content > 0 THEN RETURN false; END IF;

    SELECT COUNT(*)
    INTO v_missing_pass
    FROM public.curriculum_lessons cl
    WHERE cl.program_id = p_program_id
      AND cl.step_type::text IN ('checkpoint', 'exam')
      AND NOT EXISTS (
        SELECT 1 FROM public.checkpoint_scores cs
        WHERE cs.user_id   = p_user_id
          AND cs.lesson_id = cl.id
          AND cs.passed    = true
      );

    IF v_missing_pass > 0 THEN RETURN false; END IF;

  ELSE
    -- ── course_lessons path (blueprint-seeded courses) ────────────────────────

    SELECT COUNT(*)
    INTO v_missing_content
    FROM public.course_lessons col
    JOIN public.courses c ON c.id = col.course_id
    WHERE c.program_id = p_program_id
      AND col.lesson_type::text IN ('lesson', 'lab', 'assignment', 'certification')
      AND NOT EXISTS (
        SELECT 1 FROM public.lesson_progress lp
        WHERE lp.user_id   = p_user_id
          AND lp.lesson_id = col.id
          AND (COALESCE(lp.completed, false) = true OR lp.completed_at IS NOT NULL)
      );

    IF v_missing_content > 0 THEN RETURN false; END IF;

    SELECT COUNT(*)
    INTO v_missing_pass
    FROM public.course_lessons col
    JOIN public.courses c ON c.id = col.course_id
    WHERE c.program_id = p_program_id
      AND col.lesson_type::text IN ('checkpoint', 'exam')
      AND NOT EXISTS (
        SELECT 1 FROM public.checkpoint_scores cs
        WHERE cs.user_id   = p_user_id
          AND cs.lesson_id = col.id
          AND cs.passed    = true
      );

    IF v_missing_pass > 0 THEN RETURN false; END IF;

  END IF;

  RETURN true;
END;
$function$;
