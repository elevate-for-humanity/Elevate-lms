import 'server-only';

import type { SupabaseClient } from '@/lib/supabase';

/** Read the assessment ledger written by /api/lessons/[lessonId]/checkpoint. */
export async function loadLessonAssessmentResults(
  db: SupabaseClient,
  userId: string,
  courseIds: string[],
  options: { includeUnreleased?: boolean } = {},
) {
  if (!courseIds.length) return [];
  let query = db
    .from('course_lessons')
    .select('id,course_id,title,lesson_type,passing_score,order_index,is_published,quiz_questions,duration_minutes')
    .in('course_id', courseIds)
    .or('lesson_type.in.(checkpoint,quiz,exam),quiz_questions.not.eq.[]')
    .order('order_index');
  // Dec 7, 2026: the default published-only view made assigned assessments
  // in an active enrollment INVISIBLE whenever their lessons were
  // unpublished (Crystal's 9 Bookkeeping quizzes vanished from My Quizzes
  // while the enrollment stayed "Active"). Callers that list a learner's
  // assigned assessments pass includeUnreleased so those lessons surface
  // with an honest released/hasQuestions state instead of disappearing.
  if (!options.includeUnreleased) query = query.eq('is_published', true);
  const { data: lessons, error: lessonError } = await query;
  if (lessonError) throw lessonError;
  const { data: attempts, error: attemptError } = await db
    .from('checkpoint_scores')
    .select('lesson_id,score,passed,created_at')
    .eq('user_id', userId)
    .in('course_id', courseIds)
    .order('created_at', { ascending: false });
  if (attemptError) throw attemptError;
  return (lessons || []).map((lesson) => {
    const scores = (attempts || []).filter((attempt) => attempt.lesson_id === lesson.id);
    const questionCount = Array.isArray(lesson.quiz_questions) ? lesson.quiz_questions.length : 0;
    return {
      ...lesson,
      attempts: scores.length,
      lastAttemptAt: scores[0]?.created_at || null,
      bestScore: scores.length ? Math.max(...scores.map((attempt) => Number(attempt.score))) : null,
      passed: scores.some((attempt) => attempt.passed === true),
      // Dec 7, 2026: honest-state fields for assigned-but-not-attemptable
      // assessments (unreleased lesson, zero saved questions, external
      // GMetrix practice exams whose questions live off-platform).
      released: lesson.is_published !== false,
      questionCount,
      hasQuestions: questionCount > 0,
      externalProvider: /gmetrix/i.test(lesson.title ?? '') ? 'GMetrix' : null,
    };
  });
}
