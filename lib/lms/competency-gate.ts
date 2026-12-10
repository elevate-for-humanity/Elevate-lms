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
import { hvacPracticalChapter, hvacWrittenKey, hvacObservation, checkHvacAnswers } from './hvac-workbook-practicals';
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
    .select('practical_required, competency_checks, content_json')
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
  // A legacy step approval contains neither the written rubric nor trainer evidence.
  // Restrict this rule to the four authored cases and keep other programs unchanged.
  const chapter = hvacPracticalChapter(lessonId);
  const caseKey = chapter ? hvacWrittenKey(chapter) : null;
  if (caseKey) approvedKeys.delete(caseKey);
  const { data: practicals, error: practicalError } = await db.from('course_practical_submissions')
    .select(chapter === 8
      ? 'status,competency_keys,evidence,learner_attestation,submitted_at,updated_at,course_practical_reviews(reviewer_id,decision,competency_results,reviewed_at,hvac_observation)'
      : 'status,competency_keys,evidence,learner_attestation,submitted_at,updated_at,course_practical_reviews(reviewer_id,decision,competency_results,reviewed_at)')
    .eq('learner_id', userId).eq('lesson_id', lessonId).order('updated_at', { ascending: false });
  if (practicalError) throw new Error(`Failed to load practical reviews: ${practicalError.message}`);
  for (const key of requiredKeys) {
    const latest = (practicals ?? []).find((submission: any) => submission.competency_keys?.includes(key));
    if (!latest) continue;
    if (chapter && key === caseKey) {
      const reviews = latest.course_practical_reviews;
      const review = reviews?.[0];
      const marks = review?.competency_results;
      const checks = checkHvacAnswers(chapter, latest.evidence?.[0]?.answers);
      if (reviews?.length !== 1 || !review || review.reviewer_id === userId ||
          !checks || !Object.values(checks).every(Boolean) ||
          ![1, 2, 3].every(i => marks?.['hvac.' + chapter + '.' + i] === true)) continue;
      if (chapter === 8) {
        const record = hvacObservation.safeParse('hvac_observation' in review ? review.hvac_observation : null);
        if (!record.success || Date.parse(record.data.observedOn) > Date.parse(review.reviewed_at) ||
            !['classification', 'measurement', 'disconnection'].every(k => marks?.['hvac.8.observed.' + k] === true)) continue;
      }
    }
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
): Promise<string[]> {
  const results = await Promise.all(
    practicalLessonIds.map((lessonId) =>
      checkCompetencyGate(db, { userId, lessonId, requireConfiguredRubric: true }),
    ),
  );
  const unconfigured = results.filter((result) => !result.applicable).length;
  const unsigned = results.filter((result) => result.applicable && !result.allowed).length;
  const blockers: string[] = [];
  if (unconfigured) blockers.push(`School staff need to configure the rubric for ${unconfigured} required practical lesson(s)`);
  if (unsigned) blockers.push(`${unsigned} required practical lesson(s) still need instructor approval`);
  return blockers;
}
