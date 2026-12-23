-- Exam-ready chain repair: re-point readiness evaluation and automatic exam
-- authorization at the LIVE course store.
--
-- Defect (verified against production 2026-12-23):
--   * trg_auto_exam_authorization -> auto_create_exam_authorization()
--     resolved the program through curriculum_lessons, and
--     evaluate_exam_readiness_internal() computed checkpoints, lessons and
--     competencies entirely from curriculum_lessons. The live platform
--     writes checkpoint_scores and lesson_progress against course_lessons
--     (production: 136/136 checkpoint_scores rows and 142/142
--     lesson_progress rows reference course_lessons; 0 reference
--     curriculum_lessons), so the program always resolved NULL / readiness
--     could never be satisfied and NO exam authorization has ever been
--     created (exam_authorizations = 0 rows, exam_results = 0 rows).
--   * The same trigger function also read
--     program_certification_pathways.credential_id and .active; the real
--     columns are credential_registry_id and is_active.
--
-- Repair (semantics preserved from the original functions):
--   * Program resolves from checkpoint_scores.course_id -> courses.program_id
--     (fallback: through the scored lesson's course).
--   * Readiness is evaluated against the learner's own course for the
--     program (their non-revoked course_enrollments row; fallback: the
--     program course with the most lessons).
--   * Checkpoint lessons are course_lessons with lesson_type in
--     ('quiz','checkpoint','exam') — the same discriminator the
--     lesson-complete route uses. A checkpoint counts once per lesson
--     (best passed score), however many attempts exist.
--   * Content lessons are course_lessons outside the assessment/lab types;
--     completion reads lesson_progress (live store).
--   * Competency domains match course_lessons.domain_key (the live
--     equivalent of the retired competency_keys array).
--   * Lab sign-off reads step_submissions joined to course_lessons labs.
--   * Pathways read credential_registry_id / is_active.
--
-- No data is written by this migration; it replaces two function bodies.

CREATE OR REPLACE FUNCTION public.evaluate_exam_readiness_internal(p_user_id uuid, p_program_id uuid)
 RETURNS exam_readiness_result
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rule          program_exam_ready_rules%ROWTYPE;
  v_result        exam_readiness_result;
  v_reasons       text[] := '{}';

  v_total_checkpoints   integer := 0;
  v_passed_checkpoints  integer := 0;
  v_avg_score           numeric(5,2) := 0;

  v_total_lessons       integer := 0;
  v_completed_lessons   integer := 0;

  v_total_competencies  integer := 0;
  v_met_competencies    integer := 0;

  v_lab_signoff_met     boolean := false;

  -- The learner's own course for this program (live store).
  v_course_id           uuid;
BEGIN
  -- Load rule for this program
  SELECT * INTO v_rule
  FROM program_exam_ready_rules
  WHERE program_id = p_program_id;

  -- No rule defined = not ready
  IF NOT FOUND THEN
    v_result.is_ready := false;
    v_result.failure_reasons := ARRAY['No exam ready rules defined for this program'];
    RETURN v_result;
  END IF;

  -- The course this learner is actually taking for the program: their
  -- non-revoked course_enrollments row wins; otherwise the program's
  -- fullest course (never an arbitrary LIMIT 1 over duplicate variants).
  SELECT ce.course_id INTO v_course_id
  FROM course_enrollments ce
  JOIN courses c ON c.id = ce.course_id
  WHERE ce.student_id = p_user_id
    AND c.program_id = p_program_id
    AND ce.status <> 'revoked'
    AND ce.revoked_at IS NULL
  ORDER BY ce.created_at DESC
  LIMIT 1;

  IF v_course_id IS NULL THEN
    SELECT c.id INTO v_course_id
    FROM courses c
    WHERE c.program_id = p_program_id
    ORDER BY (SELECT COUNT(*) FROM course_lessons cl WHERE cl.course_id = c.id) DESC,
             c.created_at ASC
    LIMIT 1;
  END IF;

  IF v_course_id IS NULL THEN
    v_result.is_ready := false;
    v_result.failure_reasons := ARRAY['No course configured for this program'];
    RETURN v_result;
  END IF;

  -- ── CHECKPOINT EVALUATION (live store: course_lessons) ─────────────
  IF v_rule.require_all_checkpoints THEN
    SELECT
      COUNT(*)::integer,
      COUNT(*) FILTER (WHERE best.passed_score IS NOT NULL)::integer,
      COALESCE(AVG(best.passed_score), 0)::numeric(5,2)
    INTO v_total_checkpoints, v_passed_checkpoints, v_avg_score
    FROM course_lessons cl
    LEFT JOIN LATERAL (
      SELECT MAX(cs.score) AS passed_score
      FROM checkpoint_scores cs
      WHERE cs.lesson_id = cl.id
        AND cs.user_id = p_user_id
        AND cs.passed = true
    ) best ON true
    WHERE cl.course_id = v_course_id
      AND cl.lesson_type IN ('quiz', 'checkpoint', 'exam');

    IF v_total_checkpoints = 0 THEN
      v_reasons := v_reasons || ARRAY['No checkpoints defined for this program'];
    ELSE
      IF v_passed_checkpoints < v_total_checkpoints THEN
        v_reasons := v_reasons || ARRAY[
          format('Checkpoints: %s of %s passed', v_passed_checkpoints, v_total_checkpoints)
        ];
      END IF;

      IF v_avg_score < v_rule.min_avg_checkpoint_score THEN
        v_reasons := v_reasons || ARRAY[
          format('Average checkpoint score %s%% is below required %s%%',
            v_avg_score, v_rule.min_avg_checkpoint_score)
        ];
      END IF;
    END IF;
  END IF;

  -- ── LESSON COMPLETION (live store: lesson_progress) ────────────────
  IF v_rule.require_all_lessons THEN
    SELECT COUNT(*)::integer
    INTO v_total_lessons
    FROM course_lessons
    WHERE course_id = v_course_id
      AND lesson_type NOT IN ('quiz', 'checkpoint', 'exam', 'lab');

    SELECT COUNT(DISTINCT cl.id)::integer
    INTO v_completed_lessons
    FROM course_lessons cl
    JOIN lesson_progress lp
      ON lp.lesson_id = cl.id AND lp.user_id = p_user_id AND lp.completed = true
    WHERE cl.course_id = v_course_id
      AND cl.lesson_type NOT IN ('quiz', 'checkpoint', 'exam', 'lab');

    IF v_completed_lessons < v_total_lessons THEN
      v_reasons := v_reasons || ARRAY[
        format('Lessons: %s of %s completed', v_completed_lessons, v_total_lessons)
      ];
    END IF;
  END IF;

  -- ── COMPETENCY COVERAGE (live store: course_lessons.domain_key) ────
  IF v_rule.require_all_competencies THEN
    SELECT COUNT(*)::integer
    INTO v_total_competencies
    FROM program_competency_domains
    WHERE program_id = p_program_id AND is_required = true;

    SELECT COUNT(DISTINCT pcd.domain_key)::integer
    INTO v_met_competencies
    FROM program_competency_domains pcd
    WHERE pcd.program_id = p_program_id
      AND pcd.is_required = true
      AND EXISTS (
        SELECT 1
        FROM course_lessons cl
        JOIN checkpoint_scores cs
          ON cs.lesson_id = cl.id
          AND cs.user_id = p_user_id
          AND cs.passed = true
        WHERE cl.course_id = v_course_id
          AND cl.lesson_type IN ('quiz', 'checkpoint', 'exam')
          AND cl.domain_key = pcd.domain_key
      );

    IF v_met_competencies < v_total_competencies THEN
      DECLARE
        v_missing_domains text;
      BEGIN
        SELECT string_agg(pcd.domain_name, ', ')
        INTO v_missing_domains
        FROM program_competency_domains pcd
        WHERE pcd.program_id = p_program_id
          AND pcd.is_required = true
          AND NOT EXISTS (
            SELECT 1
            FROM course_lessons cl
            JOIN checkpoint_scores cs
              ON cs.lesson_id = cl.id
              AND cs.user_id = p_user_id
              AND cs.passed = true
            WHERE cl.course_id = v_course_id
              AND cl.lesson_type IN ('quiz', 'checkpoint', 'exam')
              AND cl.domain_key = pcd.domain_key
          );

        v_reasons := v_reasons || ARRAY[
          format('Missing competency domains: %s', COALESCE(v_missing_domains, 'unknown'))
        ];
      END;
    END IF;
  END IF;

  -- ── LAB / CLINICAL SIGNOFF (live store) ────────────────────────────
  IF v_rule.require_lab_signoff THEN
    SELECT EXISTS (
      SELECT 1
      FROM step_submissions ss
      JOIN course_lessons cl ON cl.id = ss.lesson_id
      WHERE ss.user_id = p_user_id
        AND cl.course_id = v_course_id
        AND cl.lesson_type = 'lab'
        AND ss.status = 'approved'
    ) INTO v_lab_signoff_met;

    IF NOT v_lab_signoff_met THEN
      v_reasons := v_reasons || ARRAY['Clinical skills lab sign-off not completed'];
    END IF;
  ELSE
    v_lab_signoff_met := true;
  END IF;

  -- ── ASSEMBLE RESULT ────────────────────────────────────────────────
  v_result.avg_checkpoint_score := v_avg_score;
  v_result.checkpoints_passed   := v_passed_checkpoints;
  v_result.checkpoints_total    := v_total_checkpoints;
  v_result.lessons_completed    := v_completed_lessons;
  v_result.lessons_total        := v_total_lessons;
  v_result.competencies_met     := v_met_competencies;
  v_result.competencies_total   := v_total_competencies;
  v_result.lab_signoff_met      := v_lab_signoff_met;
  v_result.failure_reasons      := v_reasons;
  v_result.is_ready             := (array_length(v_reasons, 1) IS NULL);

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.auto_create_exam_authorization()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_program_id    uuid;
  v_readiness     exam_readiness_result;
  v_credential_id uuid;
  v_pathway_id    uuid;
  v_enrollment_id uuid;
BEGIN
  -- Get program_id from the scored course (live store). checkpoint_scores
  -- carries course_id directly; fall back through the scored lesson.
  SELECT c.program_id INTO v_program_id
  FROM courses c
  WHERE c.id = NEW.course_id;

  IF v_program_id IS NULL THEN
    SELECT c.program_id INTO v_program_id
    FROM course_lessons cl
    JOIN courses c ON c.id = cl.course_id
    WHERE cl.id = NEW.lesson_id;
  END IF;

  IF v_program_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Evaluate readiness
  v_readiness := evaluate_exam_readiness(NEW.user_id, v_program_id);

  IF NOT v_readiness.is_ready THEN
    RETURN NEW;
  END IF;

  -- Already authorized? Skip.
  IF EXISTS (
    SELECT 1 FROM exam_authorizations
    WHERE user_id = NEW.user_id
      AND program_id = v_program_id
      AND status NOT IN ('expired', 'revoked')
  ) THEN
    RETURN NEW;
  END IF;

  -- Get primary credential for this program (live columns:
  -- credential_registry_id / is_active).
  SELECT pcp.credential_registry_id, pcp.id
  INTO v_credential_id, v_pathway_id
  FROM program_certification_pathways pcp
  WHERE pcp.program_id = v_program_id
    AND pcp.is_primary = true
    AND pcp.is_active = true
  LIMIT 1;

  IF v_pathway_id IS NULL THEN
    RETURN NEW; -- No pathway configured yet — do not block
  END IF;

  -- Get enrollment_id (an active enrollment wins; a just-completed one
  -- still identifies the learner's program record).
  SELECT id INTO v_enrollment_id
  FROM program_enrollments
  WHERE user_id = NEW.user_id
    AND program_id = v_program_id
    AND status IN ('active', 'completed')
  ORDER BY (status = 'active') DESC, created_at DESC
  LIMIT 1;

  -- Create authorization
  INSERT INTO exam_authorizations (
    user_id, credential_id, program_id, enrollment_id,
    pathway_id, status, authorized_at,
    expires_at, notes
  ) VALUES (
    NEW.user_id,
    v_credential_id,
    v_program_id,
    v_enrollment_id,
    v_pathway_id,
    'authorized',
    now(),
    now() + interval '180 days', -- 6-month window to sit for exam
    format('Auto-authorized: avg score %s%%, %s/%s checkpoints passed',
      v_readiness.avg_checkpoint_score,
      v_readiness.checkpoints_passed,
      v_readiness.checkpoints_total)
  );

  RETURN NEW;
END;
$function$;
