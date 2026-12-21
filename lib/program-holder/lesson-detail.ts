/**
 * Lesson-level progress derivation for the program-holder Students section
 * (Phase 2). Pure module — no I/O. The workspace loader feeds it the
 * roster's course structure and lesson_progress rows; the same functions
 * are unit-tested directly.
 *
 * KEYING (pinned Dec 20, 2026 from the write path):
 * lesson_progress.user_id holds the learner's AUTH user id. The learner
 * app writes it that way in every write path:
 * - apps/lms/app/api/courses/[courseId]/lessons/[lessonId]/progress/route.ts
 *   upserts { user_id: user.id } from the verified session;
 * - lib/lms/engine/completion.ts recordStepCompletion upserts the userId
 *   its learner-surface callers pass from the session;
 * - lib/learner + lib/lms/engine/progress.ts read it back with
 *   .eq('user_id', <auth user id>).
 * program_enrollments carries that same auth id in `user_id` (the
 * enroll_application RPC and lib/enrollment/auto-enroll.ts write only
 * user_id = the application's/provisioned auth user id), while some
 * writers (e.g. lib/admin/bulk-import.ts) populate `student_id` with the
 * auth id instead. So the primary key is enrollment.user_id, with a
 * defensive fallback to enrollment.student_id when it differs — rows are
 * collected under BOTH ids and deduped by lesson_id. (The older
 * lib/automation/enrollment-automation.ts keys on student_id alone and
 * lib/program-holder/enrollment-identity.ts learnerProfileId() returns
 * null when the two disagree; neither is the write path, so neither is
 * followed here.)
 *
 * STATE SEMANTICS (match the student's own dashboard):
 * - completed: the deduped lesson_progress row has completed === true
 *   (the same signal lib/lms/engine/progress.ts getLearnerProgress uses,
 *   with percentages from lib/lms/progress-calc.ts calcProgressPercent).
 * - opened: a row exists but is not completed (the write paths only
 *   create a row when the learner opens/watches the lesson — the progress
 *   route sets last_watched on every save).
 * - untouched: no row for the lesson.
 */

import { calcProgressPercent } from '@/lib/lms/progress-calc';

export type LessonState = 'completed' | 'opened' | 'untouched';

export type LessonProgressRecord = {
  user_id?: string | null;
  course_id?: string | null;
  lesson_id?: string | null;
  completed?: boolean | null;
  completed_at?: string | null;
  last_watched?: string | null;
  time_spent_seconds?: number | null;
  updated_at?: string | null;
};

export type CourseLessonNode = { lessonId: string; title: string };
export type CourseModuleNode = {
  moduleId: string | null;
  title: string;
  lessons: CourseLessonNode[];
};
export type CourseStructure = {
  courseId: string;
  title: string;
  modules: CourseModuleNode[];
};

export type HolderLessonState = CourseLessonNode & { state: LessonState };
export type HolderModuleProgress = {
  moduleId: string | null;
  title: string;
  lessons: HolderLessonState[];
};
export type HolderCourseProgress = {
  courseId: string;
  title: string;
  totalLessons: number;
  completedLessons: number;
  openedLessons: number;
  untouchedLessons: number;
  /** calcProgressPercent semantics — identical to the learner dashboard. */
  progressPercent: number;
  modules: HolderModuleProgress[];
};

export type HolderEnrollmentLessonDetail = {
  enrollmentId: string;
  totalLessons: number;
  completedLessons: number;
  openedLessons: number;
  untouchedLessons: number;
  progressPercent: number;
  /** Lessons completed inside the given week window (0 without a window). */
  completedThisWeek: number;
  courses: HolderCourseProgress[];
};

/**
 * Ids a roster enrollment's lesson_progress rows may be keyed under:
 * user_id first (the id the learner app writes), then student_id as the
 * defensive fallback when it carries a different value.
 */
export function candidateLearnerIds(enrollment: {
  user_id?: string | null;
  student_id?: string | null;
}): string[] {
  const ids: string[] = [];
  for (const value of [enrollment.user_id, enrollment.student_id]) {
    if (typeof value === 'string' && value.trim() && !ids.includes(value)) ids.push(value);
  }
  return ids;
}

export function lessonStateOf(row: LessonProgressRecord | null | undefined): LessonState {
  if (!row) return 'untouched';
  if (row.completed === true) return 'completed';
  return 'opened';
}

function rowRecency(row: LessonProgressRecord): string {
  return String(row.updated_at || row.last_watched || row.completed_at || '');
}

/**
 * Index one enrollment's lesson_progress rows by lesson_id. Rows written
 * under either candidate id are merged; when both ids have a row for the
 * same lesson the completed row wins, then the most recently touched row,
 * so a fallback-id duplicate can never mask real progress.
 */
export function indexLessonProgress(
  enrollment: { user_id?: string | null; student_id?: string | null },
  rows: readonly LessonProgressRecord[],
): Map<string, LessonProgressRecord> {
  const ids = new Set(candidateLearnerIds(enrollment));
  const byLesson = new Map<string, LessonProgressRecord>();
  if (!ids.size) return byLesson;
  for (const row of rows) {
    if (!row || typeof row.lesson_id !== 'string' || !row.lesson_id) continue;
    if (typeof row.user_id !== 'string' || !ids.has(row.user_id)) continue;
    const existing = byLesson.get(row.lesson_id);
    if (!existing) {
      byLesson.set(row.lesson_id, row);
      continue;
    }
    if (lessonStateOf(row) === 'completed' && lessonStateOf(existing) !== 'completed') {
      byLesson.set(row.lesson_id, row);
    } else if (
      lessonStateOf(row) === lessonStateOf(existing) &&
      rowRecency(row) > rowRecency(existing)
    ) {
      byLesson.set(row.lesson_id, row);
    }
  }
  return byLesson;
}

/** Count deduped completed rows whose completed_at date falls in [start, end). */
export function countCompletedInWindow(
  byLesson: ReadonlyMap<string, LessonProgressRecord>,
  window: { start: string; end: string } | null,
): number {
  if (!window) return 0;
  let count = 0;
  for (const row of byLesson.values()) {
    if (row.completed !== true || !row.completed_at) continue;
    const day = String(row.completed_at).slice(0, 10);
    if (day >= window.start && day < window.end) count += 1;
  }
  return count;
}

export function buildEnrollmentLessonDetail(input: {
  enrollment: { id: string; user_id?: string | null; student_id?: string | null };
  courses: readonly CourseStructure[];
  progressRows: readonly LessonProgressRecord[];
  /** Current-week window from pace.computePace; null before the start date. */
  weekWindow: { start: string; end: string } | null;
}): HolderEnrollmentLessonDetail {
  const byLesson = indexLessonProgress(input.enrollment, input.progressRows);
  const courses: HolderCourseProgress[] = input.courses.map((course) => {
    let total = 0;
    let completed = 0;
    let opened = 0;
    const modules: HolderModuleProgress[] = course.modules.map((module) => ({
      moduleId: module.moduleId,
      title: module.title,
      lessons: module.lessons.map((lesson) => {
        const state = lessonStateOf(byLesson.get(lesson.lessonId));
        total += 1;
        if (state === 'completed') completed += 1;
        else if (state === 'opened') opened += 1;
        return { ...lesson, state };
      }),
    }));
    return {
      courseId: course.courseId,
      title: course.title,
      totalLessons: total,
      completedLessons: completed,
      openedLessons: opened,
      untouchedLessons: total - completed - opened,
      progressPercent: calcProgressPercent(completed, total),
      modules,
    };
  });
  const totalLessons = courses.reduce((sum, course) => sum + course.totalLessons, 0);
  const completedLessons = courses.reduce((sum, course) => sum + course.completedLessons, 0);
  const openedLessons = courses.reduce((sum, course) => sum + course.openedLessons, 0);
  return {
    enrollmentId: input.enrollment.id,
    totalLessons,
    completedLessons,
    openedLessons,
    untouchedLessons: totalLessons - completedLessons - openedLessons,
    progressPercent: calcProgressPercent(completedLessons, totalLessons),
    completedThisWeek: countCompletedInWindow(byLesson, input.weekWindow),
    courses,
  };
}
