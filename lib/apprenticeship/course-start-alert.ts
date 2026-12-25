import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { courseOverviewPath } from '@/lib/lms/routes';
import { loadPublishedLessonProgress } from './published-lesson-progress';
import { getRegisteredProgramStandard } from './registered-program-contract';

export type CourseStartGraduationStanding = {
  theoryHoursOutstanding: number;
  termHoursRemaining: number;
  termHoursRequired: number;
};

export type CourseStartAlertData = {
  courseId: string;
  courseTitle: string;
  courseHref: string;
  totalLessons: number;
  graduation: CourseStartGraduationStanding | null;
};

function positiveNumber(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Graduation standing for the alert's theory-before-graduation variant: the
 * learner is in the final stretch of their apprenticeship term (at most a
 * quarter of the term's hours left) while theory (RTI) hours are still
 * outstanding on their program enrollment. Returns null when the learner is
 * not in that position, so the generic mandatory-start wording applies.
 */
async function loadGraduationStanding(
  db: SupabaseClient,
  userId: string,
  courseId: string,
): Promise<CourseStartGraduationStanding | null> {
  const { data: rows } = await db
    .from('program_enrollments')
    .select(
      'course_id, program_slug, status, enrollment_state, required_hours, total_hours_completed, theory_hours_completed, created_at',
    )
    .or(`user_id.eq.${userId},student_id.eq.${userId}`)
    .order('created_at', { ascending: false });
  const active = (rows || []).filter(
    (row: any) => row.status === 'active' || row.enrollment_state === 'active',
  );
  const enrollment =
    active.find((row: any) => row.course_id === courseId) || active[0] || null;
  if (!enrollment) return null;

  const termHoursRequired = positiveNumber(enrollment.required_hours);
  const termHoursCompleted = positiveNumber(enrollment.total_hours_completed);
  if (!termHoursRequired || termHoursCompleted <= 0) return null;
  const termHoursRemainingRaw = termHoursRequired - termHoursCompleted;
  if (termHoursRemainingRaw <= 0) return null;
  // Final stretch only: at most 25% of the term still to go.
  if (termHoursRemainingRaw / termHoursRequired > 0.25) return null;

  const standard = enrollment.program_slug
    ? getRegisteredProgramStandard(String(enrollment.program_slug))
    : null;
  const requiredRtiHours = positiveNumber(standard?.completion?.requiredRtiHours);
  if (!requiredRtiHours) return null;
  const theoryOutstandingRaw =
    requiredRtiHours - positiveNumber(enrollment.theory_hours_completed);
  if (theoryOutstandingRaw <= 0) return null;

  return {
    theoryHoursOutstanding: Math.round(theoryOutstandingRaw * 100) / 100,
    termHoursRemaining: Math.round(termHoursRemainingRaw),
    termHoursRequired,
  };
}

/**
 * A learner who is actively enrolled in a current course (published, active,
 * with published lessons) but has not started a single lesson in it must be
 * told to begin. Returns the most recently enrolled such course, or null when
 * every active course has been started (or the learner has no active course
 * enrollment). Data-driven from course_enrollments + lesson_progress — no
 * learner or course is named in code, so a learner moved onto a rebuilt
 * course is picked up automatically.
 */
export async function loadCourseStartAlert(
  db: SupabaseClient,
  userId: string,
): Promise<CourseStartAlertData | null> {
  const { data: enrollments, error } = await db
    .from('course_enrollments')
    .select('course_id, created_at')
    .eq('student_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: false });
  if (error || !enrollments?.length) return null;

  for (const enrollment of enrollments) {
    const courseId = enrollment.course_id as string | null;
    if (!courseId) continue;
    const { data: course } = await db
      .from('courses')
      .select('id, title, course_name, status, is_active, published_at')
      .eq('id', courseId)
      .maybeSingle();
    if (!course) continue;
    if (course.status !== 'published' || course.is_active !== true || !course.published_at) {
      continue;
    }

    const learning = await loadPublishedLessonProgress(db, courseId, userId);
    if (learning.totalLessons === 0) continue;

    const { count, error: progressError } = await db
      .from('lesson_progress')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('course_id', courseId);
    if (progressError) continue;
    if ((count ?? 0) > 0) continue;

    return {
      courseId,
      courseTitle: String(course.title || course.course_name || 'your course'),
      courseHref: courseOverviewPath(courseId),
      totalLessons: learning.totalLessons,
      graduation: await loadGraduationStanding(db, userId, courseId),
    };
  }
  return null;
}
