/**
 * lib/lms/weekly-syllabus.ts
 *
 * Display-only weekly syllabus derivation for every course.
 *
 * This is a pure, read-only projection of the lessons a course page already
 * loads: lessons stay in their existing order and are spread across weeks
 * with the even-distribution formula generalized from the Cosmetology
 * rollout (scripts/ops/cosmetology-52-week-rollout.sql) — lesson index i
 * (0-based) of N lands in week 1 + floor(i * totalWeeks / N).
 *
 * DISPLAY ONLY: this module never enables course_pacing_plans, never
 * computes availability or locks, and never writes anything. Completed
 * flags pass through untouched from lesson_progress, and the input is
 * never mutated.
 */

export interface WeeklySyllabusLesson {
  id: string;
  title: string;
  completed?: boolean;
}

export interface WeeklySyllabusWeek<L extends WeeklySyllabusLesson = WeeklySyllabusLesson> {
  week: number;
  lessons: L[];
}

export interface WeeklySyllabus<L extends WeeklySyllabusLesson = WeeklySyllabusLesson> {
  totalWeeks: number;
  weeks: Array<WeeklySyllabusWeek<L>>;
}

/** Holder-spec default pace: a course divided across 8 weeks. */
export const DEFAULT_SYLLABUS_WEEKS = 8;

function positiveInteger(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * Resolve how many weeks a course's syllabus spans:
 * the course's own duration_weeks first, then a pacing plan's total weeks,
 * then the holder-spec default of 8.
 */
export function resolveSyllabusWeeks(
  course: { duration_weeks?: number | null },
  pacingTotalWeeks?: number | null,
): number {
  return (
    positiveInteger(course?.duration_weeks) ??
    positiveInteger(pacingTotalWeeks) ??
    DEFAULT_SYLLABUS_WEEKS
  );
}

export function buildWeeklySyllabus<L extends WeeklySyllabusLesson>(input: {
  lessons: L[];
  totalWeeks?: number | null;
  defaultWeeks?: number;
}): WeeklySyllabus<L> {
  const totalWeeks =
    positiveInteger(input.totalWeeks) ??
    positiveInteger(input.defaultWeeks) ??
    DEFAULT_SYLLABUS_WEEKS;
  const lessons = input.lessons ?? [];
  const total = lessons.length;
  if (total === 0) return { totalWeeks, weeks: [] };

  const byWeek = new Map<number, L[]>();
  lessons.forEach((lesson, index) => {
    const week = 1 + Math.floor((index * totalWeeks) / total);
    const bucket = byWeek.get(week);
    if (bucket) bucket.push(lesson);
    else byWeek.set(week, [lesson]);
  });

  return {
    totalWeeks,
    // Weeks with no lessons (possible when there are fewer lessons than
    // weeks) are dropped from the output, but week numbers are preserved.
    weeks: [...byWeek.entries()]
      .sort(([a], [b]) => a - b)
      .map(([week, weekLessons]) => ({ week, lessons: weekLessons })),
  };
}
