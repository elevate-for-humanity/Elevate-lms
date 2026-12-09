import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { BOOKKEEPING_COURSE_ID } from './bookkeeping-workbook-contract';
import { checkCompetencyGate } from './competency-gate';

// The approved Intuit preparation curriculum explicitly requires all seventeen
// instructional competencies and the reviewed month-end practical before the
// original cumulative assessment. This is not a time-based pacing restriction
// and does not prevent the learner from opening their study material/workbook.
export const BOOKKEEPING_FINAL_SLUG = 'icbp-cumulative-final';
export const BOOKKEEPING_REQUIRED_COMPETENCIES = ["icbp-orientation","icbp-1-1","icbp-1-2","icbp-1-3","icbp-1-4","icbp-2-1","icbp-2-2","icbp-2-3","icbp-2-4","icbp-3-1","icbp-3-2","icbp-3-3","icbp-3-4","icbp-4-1","icbp-4-2","icbp-4-3","icbp-capstone"] as const;

type FinalLesson = { course_id: string; slug: string | null; content_json: unknown };
type Decision = { allowed: true } | { allowed: false; code: 'BOOKKEEPING_FINAL_CONFIGURATION_REQUIRED' | 'BOOKKEEPING_FINAL_LESSONS_REQUIRED' | 'BOOKKEEPING_FINAL_PRACTICAL_REQUIRED'; error: string };

export async function checkBookkeepingFinalPrerequisites(
  db: SupabaseClient, userId: string, lesson: FinalLesson,
): Promise<Decision> {
  if (lesson.course_id !== BOOKKEEPING_COURSE_ID) return { allowed: true };
  const metadata = (lesson.content_json && typeof lesson.content_json === 'object'
    ? lesson.content_json : {}) as Record<string, unknown>;
  if (lesson.slug !== BOOKKEEPING_FINAL_SLUG && metadata.assessmentRole !== 'cumulative-final') return { allowed: true };

  const configured = metadata.requiredInstructionalCompetencies;
  if (!Array.isArray(configured) || configured.length !== BOOKKEEPING_REQUIRED_COMPETENCIES.length ||
      new Set(configured).size !== BOOKKEEPING_REQUIRED_COMPETENCIES.length ||
      !BOOKKEEPING_REQUIRED_COMPETENCIES.every(id => configured.includes(id)) ||
      metadata.practicalApprovalRequired !== true) {
    return { allowed: false, code: 'BOOKKEEPING_FINAL_CONFIGURATION_REQUIRED',
      error: 'The cumulative practice assessment requirements need instructor verification.' };
  }

  const { data: rows, error: lessonsError } = await db.from('course_lessons')
    .select('id,slug,is_required,is_published,practical_required,requires_instructor_signoff')
    .eq('course_id', BOOKKEEPING_COURSE_ID).in('slug', [...BOOKKEEPING_REQUIRED_COMPETENCIES]);
  if (lessonsError) throw lessonsError;
  const required = rows ?? [];
  const capstone = required.find(row => row.slug === 'icbp-capstone');
  if (required.length !== BOOKKEEPING_REQUIRED_COMPETENCIES.length ||
      !BOOKKEEPING_REQUIRED_COMPETENCIES.every(id => required.filter(row => row.slug === id).length === 1) ||
      required.some(row => !row.id || row.is_required !== true || row.is_published !== true) ||
      new Set(required.map(row => row.id)).size !== required.length ||
      !capstone || capstone.practical_required !== true || capstone.requires_instructor_signoff !== true) {
    return { allowed: false, code: 'BOOKKEEPING_FINAL_CONFIGURATION_REQUIRED',
      error: 'The cumulative practice assessment requirements need instructor verification.' };
  }

  const { data: progress, error: progressError } = await db.from('lesson_progress')
    .select('lesson_id').eq('course_id', BOOKKEEPING_COURSE_ID)
    .eq('user_id', userId).eq('completed', true).in('lesson_id', required.map(row => row.id));
  if (progressError) throw progressError;
  const completed = new Set((progress ?? []).map(row => row.lesson_id));
  if (!required.every(row => completed.has(row.id))) {
    return { allowed: false, code: 'BOOKKEEPING_FINAL_LESSONS_REQUIRED',
      error: 'Complete all required instructional lessons and the month-end practical before submitting the cumulative assessment.' };
  }

  // A legacy or manually marked lesson-progress row cannot substitute for the
  // canonical instructor review of the practical artifact.
  const practical = await checkCompetencyGate(db, { userId, lessonId: capstone.id });
  if (practical.applicable !== true || practical.allowed !== true) {
    return { allowed: false, code: 'BOOKKEEPING_FINAL_PRACTICAL_REQUIRED',
      error: 'The month-end practical needs instructor sign-off before the cumulative assessment.' };
  }
  return { allowed: true };
}
