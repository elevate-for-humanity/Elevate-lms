/**
 * Shared sequential lesson navigation.
 *
 * One ordering rule for every learner surface — the dashboard, the lesson
 * player and Resume Learning (lib/lms/resolve-course-entry-links.ts) all
 * derive previous / next / resume targets from this module so the three can
 * never disagree about which lesson follows which.
 *
 * Rules (Elizabeth's Intuit Bookkeeping fix, Dec 22, 2026):
 * - Only lessons that belong to the requested course are considered.
 * - Only published lessons are considered.
 * - Order is order_index ascending, with the lesson id as a stable
 *   tie-break so equal order_index values can never shuffle between loads.
 */

export interface NavigableLesson {
  id: string;
  course_id: string;
  order_index: number;
  is_published: boolean;
}

export interface LessonNavigation<T extends NavigableLesson> {
  previous: T | null;
  current: T;
  next: T | null;
  position: number;
  total: number;
  isLastLesson: boolean;
}

/** The published lessons of one course, in canonical navigation order. */
export function orderedCourseLessons<T extends NavigableLesson>(
  lessons: T[],
  courseId: string,
): T[] {
  return lessons
    .filter((lesson) => lesson.course_id === courseId && lesson.is_published)
    .sort(
      (a, b) =>
        a.order_index - b.order_index || a.id.localeCompare(b.id),
    );
}

export function getLessonNavigation<T extends NavigableLesson>(
  lessons: T[],
  courseId: string,
  currentLessonId: string,
): LessonNavigation<T> {
  const ordered = orderedCourseLessons(lessons, courseId);

  const index = ordered.findIndex((lesson) => lesson.id === currentLessonId);

  if (index === -1) {
    throw new Error('Lesson not found in active curriculum');
  }

  return {
    previous: ordered[index - 1] ?? null,
    current: ordered[index],
    next: ordered[index + 1] ?? null,
    position: index + 1,
    total: ordered.length,
    isLastLesson: index === ordered.length - 1,
  };
}
