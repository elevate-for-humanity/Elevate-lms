/**
 * Deterministic "current course" selection for learner surfaces.
 *
 * Defect history (Dec 7, 2026): the learner dashboard hero / Continue
 * Learning path picked its course from the learner's PROGRAM — a program can
 * hold several courses — and the pick varied from load to load. A learner
 * enrolled in exactly one course of a multi-course program was repeatedly
 * dropped into a sibling course she was not enrolled in, while her My
 * Courses page (which lists her actual enrollments) stayed correct.
 *
 * Contract enforced here:
 * - The hero course always comes from one of the learner's own ACTIVE
 *   enrollment records — never from the program catalog on its own. A
 *   learner with no active enrollment carrying a course gets no hero
 *   course (null); there is no program fallback.
 * - A course stored on an enrollment record (program_enrollments.course_id,
 *   a course_enrollments row, or a partner enrollment) always outranks a
 *   course that was merely inferred from the enrollment's program by
 *   getUserEnrollments (marked course_inferred). An inferred course can
 *   never displace the course the learner is actually enrolled in.
 * - Partner-delivered enrollments keep their historical first preference
 *   (their continue_url leaves the LMS), and holder secondary assignments
 *   rank below the learner's primary enrolled course.
 * - Within a tier the order is total: most recent enrollment activity
 *   first (updated_at, falling back to created_at), with enrollment_id as
 *   the final tiebreak. The result is identical for every load and for
 *   every ordering of the input rows.
 *
 * Activity ranking (Dec 17, 2026): enrollment updated_at is an
 * ADMINISTRATIVE timestamp — instructor assignments, backfills, and
 * status writes all touch it — so recency alone flipped Kimberly
 * Pritchett's hero to the ICBP course an admin write had just touched,
 * while the course she had actually started and worked in (QBCU: 43
 * lessons touched, 10 completed) sat one row away, and Crystal Simms's
 * hero landed on a draft course she had never opened. Within a tier the
 * ranking is therefore by the learner's REAL course activity first:
 * a course known to be not ready (course_ready === false) ranks below
 * ready/unknown courses, a course with any learner activity (lessons
 * completed/touched, or stored progress) outranks a zero-activity
 * course no matter how fresh its enrollment row is, and activity is
 * ordered by lessons completed, lessons touched, stored progress, then
 * most recent lesson activity. Only when activity cannot separate the
 * candidates does the enrollment-recency order above apply, unchanged.
 */

export type HeroEnrollmentLike = {
  enrollment_id: string;
  source_table: string;
  course_id: string | null;
  status: string;
  created_at: string;
  updated_at?: string | null;
  /** True when course_id was inferred from the program, not stored on an enrollment record. */
  course_inferred?: boolean | null;
  assignment_kind?: string | null;
  /** Stored course progress (0–100) when the enrollment source carries it. */
  progress?: number | null;
  /** Lessons the learner has actually opened in this course (lesson_progress rows). */
  activity_lessons_touched?: number | null;
  /** Lessons the learner has completed in this course (lesson_progress rows). */
  activity_lessons_completed?: number | null;
  /** Most recent lesson_progress timestamp in this course. */
  last_activity_at?: string | null;
  /** False only when the course is known not ready (no published lessons). */
  course_ready?: boolean;
};

export const HERO_ACTIVE_STATUSES: readonly string[] = [
  'active',
  'enrolled',
  'in_progress',
  'confirmed',
];

export function isHeroActiveStatus(status: string | null | undefined): boolean {
  return HERO_ACTIVE_STATUSES.includes(String(status ?? '').toLowerCase());
}

/**
 * Selection tier for a course-carrying enrollment. Lower wins.
 * 0 partner delivery, 1 enrolled course (primary), 2 enrolled course
 * (holder secondary assignment), 3 program-inferred course.
 */
export function heroEnrollmentTier(row: HeroEnrollmentLike): number {
  if (row.source_table === 'partner_lms_enrollments') return 0;
  if (row.course_inferred) return 3;
  return row.assignment_kind === 'secondary' ? 2 : 1;
}

/**
 * Recency order shared by the learner selectors: most recent enrollment
 * activity first (updated_at, falling back to created_at), with
 * enrollment_id as the final tiebreak so the order is total and stable
 * across loads and input orderings.
 */
export function compareEnrollmentRecency(
  a: Pick<HeroEnrollmentLike, 'enrollment_id' | 'created_at' | 'updated_at'>,
  b: Pick<HeroEnrollmentLike, 'enrollment_id' | 'created_at' | 'updated_at'>,
): number {
  const aTime = Date.parse(a.updated_at || a.created_at || '') || 0;
  const bTime = Date.parse(b.updated_at || b.created_at || '') || 0;
  if (bTime !== aTime) return bTime - aTime;
  return String(a.enrollment_id ?? '').localeCompare(String(b.enrollment_id ?? ''));
}

function activityNumbers(row: HeroEnrollmentLike): {
  completed: number;
  touched: number;
  progress: number;
} {
  return {
    completed: Math.max(0, Number(row.activity_lessons_completed ?? 0) || 0),
    touched: Math.max(0, Number(row.activity_lessons_touched ?? 0) || 0),
    progress: Math.max(0, Number(row.progress ?? 0) || 0),
  };
}

function hasCourseActivity(row: HeroEnrollmentLike): boolean {
  const activity = activityNumbers(row);
  return activity.completed > 0 || activity.touched > 0 || activity.progress > 0;
}

/**
 * Activity order within a selection tier (Dec 17, 2026): a course known
 * to be not ready ranks last; a course the learner has actually worked
 * in outranks a zero-activity course regardless of enrollment-row
 * freshness; activity is ordered by lessons completed, lessons touched,
 * stored progress, then most recent lesson activity. Returns 0 when
 * activity cannot separate the rows, leaving the decision to the
 * enrollment-recency order.
 */
export function compareHeroActivity(
  a: HeroEnrollmentLike,
  b: HeroEnrollmentLike,
): number {
  const aNotReady = a.course_ready === false ? 1 : 0;
  const bNotReady = b.course_ready === false ? 1 : 0;
  if (aNotReady !== bNotReady) return aNotReady - bNotReady;
  const aHas = hasCourseActivity(a) ? 1 : 0;
  const bHas = hasCourseActivity(b) ? 1 : 0;
  if (aHas !== bHas) return bHas - aHas;
  const A = activityNumbers(a);
  const B = activityNumbers(b);
  if (B.completed !== A.completed) return B.completed - A.completed;
  if (B.touched !== A.touched) return B.touched - A.touched;
  if (B.progress !== A.progress) return B.progress - A.progress;
  const aTime = Date.parse(a.last_activity_at || '') || 0;
  const bTime = Date.parse(b.last_activity_at || '') || 0;
  return bTime - aTime;
}

/**
 * Total order over enrollments: selection tier first, then the
 * learner's real course activity, then enrollment recency.
 * Two rows can never compare equal unless they are the same enrollment.
 */
export function compareHeroEnrollments(
  a: HeroEnrollmentLike,
  b: HeroEnrollmentLike,
): number {
  const tierDelta = heroEnrollmentTier(a) - heroEnrollmentTier(b);
  if (tierDelta !== 0) return tierDelta;
  const activityDelta = compareHeroActivity(a, b);
  if (activityDelta !== 0) return activityDelta;
  return compareEnrollmentRecency(a, b);
}

/**
 * The enrollment whose course the dashboard hero and Continue Learning
 * must present, or null when the learner has no active enrollment that
 * carries a course. Never mutates the input array.
 */
export function selectHeroEnrollment<T extends HeroEnrollmentLike>(
  enrollments: readonly T[],
): T | null {
  const candidates = enrollments.filter(
    (row) => Boolean(row.course_id) && isHeroActiveStatus(row.status),
  );
  if (!candidates.length) return null;
  return [...candidates].sort(compareHeroEnrollments)[0] ?? null;
}
