/**
 * Competency gate — single source of truth.
 *
 * Determines whether a learner has all required instructor sign-offs
 * for a practical lesson before it can be marked complete.
 *
 * Usage:
 *   const gate = await checkCompetencyGate(db, { userId, lessonId });
 *   if (!gate.allowed) return 403 with gate.missingKeys
 */

import type { SupabaseClient } from '@/lib/supabase';
import { logger } from '@/lib/logger';
import { HVAC_COURSE_ID } from './hvac-workbook-contract';
import { hvacPracticalChapter, hvacWrittenKey, hvacWrittenLessonIds, hvacObservation, checkHvacAnswers } from './hvac-workbook-practicals';
import { requiredPracticalKeys, practicalReviewPasses } from './course-practical-policy';
import { recordParisObservation } from '@/lib/ai/runtime/supervision';
import { reportCourseBlockToParis } from '@/lib/lms/lesson-requirements';

interface CompetencyCheck {
  key: string;
  requiresInstructorSignoff?: boolean;
}

export interface CompetencyGateResult {
  /** True when the learner may proceed to completion. */
  allowed: boolean;
  /** Keys of competency checks that still need instructor approval. Empty when allowed. */
  missingKeys: string[];
  /**
   * True when the lesson has practical_required=true with a configured
   * rubric. False means the gate was not applicable — either the lesson
   * has no sign-off requirement, or its practical requirement is
   * unconfigured (no rubric keys), in which case the learner is allowed
   * through and the configuration error is routed to the repair layer
   * instead of blocking the student.
   */
  applicable: boolean;
}

/**
 * Check whether all required competency sign-offs exist for a learner + lesson.
 *
 * @param db   Admin Supabase client (service role — bypasses RLS for cross-user reads)
 * @param opts userId and lessonId (= course_lessons.id = course_lesson_id on step_submissions)
 */
export async function checkCompetencyGate(
  db: SupabaseClient,
  { userId, lessonId, deferObservation, requireConfiguredRubric = false }: {
    userId: string;
    lessonId: string;
    deferObservation?: (write: () => Promise<void>) => void;
    requireConfiguredRubric?: boolean;
  },
): Promise<CompetencyGateResult> {
  // Load lesson metadata
  const { data: lesson, error: lessonErr } = await db
    .from('course_lessons')
    .select('course_id,is_required,is_published,requires_verification,requires_instructor_signoff,practical_required,competency_checks,content_json')
    .eq('id', lessonId)
    .maybeSingle();

  if (lessonErr) {
    // Surface real DB errors — do not swallow them
    logger.error('[competency-gate] Failed to load lesson metadata', undefined, {
      lessonId,
      error: lessonErr.message,
    });
    throw new Error(`Failed to load lesson for competency gate: ${lessonErr.message}`);
  }

  // The four published cases have their own immutable evidence and checks.
  // A changed database flag must never silently remove their instructor gate.
  const chapter = hvacPracticalChapter(lessonId);
  if (chapter) {
    const key = hvacWrittenKey(chapter);
    const authored = lesson?.content_json?.experience?.practicalTask?.competencyKeys;
    if (lesson?.course_id !== HVAC_COURSE_ID || lesson.is_required !== true ||
        lesson.is_published !== true || lesson.practical_required !== true ||
        lesson.requires_verification !== true || lesson.requires_instructor_signoff !== false ||
        !Array.isArray(authored) || authored.length !== 1 || authored[0] !== key ||
        requiredPracticalKeys(lesson).length !== 1) {
      return { allowed: false, applicable: false, missingKeys: [key] };
    }

    // Same scope and latest-attempt ordering as hvac_workbook_attempts. Never
    // substitute an older approval, legacy step or unrelated practical.
    const { data: latest, error } = await db.from('course_practical_submissions')
      .select('interaction_id,status,competency_keys,evidence,learner_attestation,submitted_at,course_practical_reviews(reviewer_id,decision,comments,competency_results,reviewed_at,hvac_observation)')
      .eq('learner_id', userId).eq('course_id', HVAC_COURSE_ID).eq('lesson_id', lessonId)
      .like('interaction_id', 'hvac-written:v1:%')
      .order('submitted_at', { ascending: false }).order('id', { ascending: false })
      .limit(1).maybeSingle();
    if (error) throw new Error(`Failed to load HVAC practical review: ${error.message}`);

    const review = latest?.course_practical_reviews?.[0];
    const marks = review?.competency_results;
    const evidence = latest?.evidence?.[0];
    const checks = checkHvacAnswers(chapter, evidence?.answers);
    const observation = hvacObservation.safeParse(review?.hvac_observation);
    const allowed = Boolean(
      latest && latest.competency_keys?.length === 1 && latest.competency_keys[0] === key &&
      latest.evidence?.length === 1 && evidence?.type === 'text' &&
      latest.interaction_id === 'hvac-written:v1:' + (evidence.previousAttemptId ?? 'original') &&
      latest.course_practical_reviews?.length === 1 && review && review.reviewer_id !== userId &&
      review.comments?.trim().length >= 3 && practicalReviewPasses(latest, key) &&
      checks && Object.entries(checks).every(([name, ok]) => ok && evidence.checks?.[name] === true) &&
      [1, 2, 3].every(i => marks?.['hvac.' + chapter + '.' + i] === true) &&
      (chapter !== 8 || (observation.success &&
        Date.parse(observation.data.observedOn) <= Date.parse(review.reviewed_at) &&
        ['classification', 'measurement', 'disconnection'].every(k => marks?.['hvac.8.observed.' + k] === true)))
    );
    return { allowed, applicable: true, missingKeys: allowed ? [] : [key] };
  }

  // Lesson not found or no practical requirement — gate not applicable
  if (!lesson || !lesson.practical_required) {
    return { allowed: true, missingKeys: [], applicable: false };
  }

  const requiredKeys = requiredPracticalKeys(lesson);
  if (!requiredKeys.length) {
    if (requireConfiguredRubric) {
      return { allowed: false, missingKeys: [], applicable: false };
    }
    // A practical flag with no configured rubric is a COURSE-CONFIGURATION
    // error, not a learner shortfall: no submission could ever satisfy a
    // rubric that does not exist, so failing closed here strands the
    // learner permanently (owner fail-safe principle; over-blocking audit,
    // Dec 9, 2026). The gate does not apply — the learner proceeds and the
    // configuration error is recorded and queued through the existing PARIS repair path. The CONFIGURED case below is unchanged:
    // where a rubric exists, instructor sign-off is still required.
    logger.warn('[competency-gate] practical_required lesson has no configured competency keys — gate not applied, routed to repair', {
      lessonId,
      userId,
    });
    const observe = async () => {
      await Promise.all([
        recordParisObservation({
          kind: 'workflow',
          operation: 'lms.competency_gate.unconfigured',
          status: 'advisory',
          durationMs: 0,
          actorId: userId,
          correlationId: lessonId,
        }),
        reportCourseBlockToParis({
          db,
          fingerprint: `lesson-block:${lessonId}:practical-rubric-missing`,
          goal: `Lesson ${lessonId} requires a practical but has no configured competency keys. ` +
            'Restore only the rubric supported by the approved course materials. If those materials ' +
            'do not establish the requirements, leave the item blocked for course staff. Preserve sign-off rules.',
          candidate: { kind: 'lesson_practical_rubric_missing', lessonId },
        }),
      ]);
    };
    if (deferObservation) deferObservation(observe);
    else await observe();
    return { allowed: true, missingKeys: [], applicable: false };
  }

  // Query approved submissions for this learner + lesson + required keys
  const { data: approved, error: subErr } = await db
    .from('step_submissions')
    .select('competency_key')
    .eq('user_id', userId)
    .eq('course_lesson_id', lessonId)
    .eq('status', 'approved')
    .in('competency_key', requiredKeys);

  if (subErr) {
    logger.error('[competency-gate] Failed to query step_submissions', undefined, {
      lessonId,
      userId,
      error: subErr.message,
    });
    throw new Error(`Failed to query competency submissions: ${subErr.message}`);
  }

  const approvedKeys = new Set((approved ?? []).map((s) => s.competency_key));
  const { data: practicals, error: practicalError } = await db.from('course_practical_submissions')
    .select('status,competency_keys,evidence,learner_attestation,submitted_at,updated_at,course_practical_reviews(reviewer_id,decision,competency_results,reviewed_at)')
    .eq('learner_id', userId).eq('lesson_id', lessonId).order('updated_at', { ascending: false });
  if (practicalError) throw new Error(`Failed to load practical reviews: ${practicalError.message}`);
  for (const key of requiredKeys) {
    const latest = (practicals ?? []).find((submission: any) => submission.competency_keys?.includes(key));
    if (!latest) continue;
    // Newer canonical evidence is authoritative, including a failed/revised
    // review; an earlier legacy approval must never override it.
    if (practicalReviewPasses(latest, key)) approvedKeys.add(key);
    else approvedKeys.delete(key);
  }
  const missingKeys = requiredKeys.filter((k) => !approvedKeys.has(k));

  return {
    allowed: missingKeys.length === 0,
    missingKeys,
    applicable: true,
  };
}


// Course and certificate decisions require the rubric as well as its sign-offs.
export async function requiredPracticalBlockers(
  db: SupabaseClient,
  userId: string,
  practicalLessonIds: string[],
  courseId?: string,
): Promise<string[]> {
  const lessonIds = courseId?.toLowerCase() === HVAC_COURSE_ID
    ? [...new Set([...practicalLessonIds, ...hvacWrittenLessonIds()])]
    : practicalLessonIds;
  const results = await Promise.all(
    lessonIds.map((lessonId) =>
      checkCompetencyGate(db, { userId, lessonId, requireConfiguredRubric: true }),
    ),
  );
  const blockers: string[] = [];
  let unconfigured = 0;
  let unsigned = 0;
  results.forEach((result, index) => {
    const chapter = hvacPracticalChapter(lessonIds[index]);
    if (!chapter) {
      if (!result.applicable) unconfigured++;
      else if (!result.allowed) unsigned++;
    } else if (!result.applicable) {
      blockers.push(`School staff need to verify the Chapter ${chapter} practical and rubric.`);
    } else if (!result.allowed) {
      blockers.push(chapter === 8
        ? 'Chapter 8 requires instructor approval and a supervised equipment checkoff.'
        : `Chapter ${chapter} requires instructor approval of the written practical.`);
    }
  });
  if (unconfigured) blockers.push(`School staff need to configure the rubric for ${unconfigured} required practical lesson(s)`);
  if (unsigned) blockers.push(`${unsigned} required practical lesson(s) still need instructor approval`);
  return blockers;
}
