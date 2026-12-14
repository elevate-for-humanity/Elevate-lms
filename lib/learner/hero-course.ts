import { BOOKKEEPING_COURSE_ID } from '@/lib/lms/bookkeeping-workbook-contract';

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

/**
 * Total order over enrollments: selection tier first, then recency.
 * Two rows can never compare equal unless they are the same enrollment.
 */
export function compareHeroEnrollments(
  a: HeroEnrollmentLike,
  b: HeroEnrollmentLike,
): number {
  const tierDelta = heroEnrollmentTier(a) - heroEnrollmentTier(b);
  if (tierDelta !== 0) return tierDelta;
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
  // The Intuit replacement and historical QuickBooks course may both remain
  // enrolled to preserve saved work. Resume the enrolled replacement rather
  // than sending the dashboard back into the historical curriculum. Never
  // infer replacement access from program membership alone.
  const hasBookkeepingReplacement = candidates.some(
    (row) => row.course_id === BOOKKEEPING_COURSE_ID && !row.course_inferred,
  );
  const currentCandidates = hasBookkeepingReplacement
    ? candidates.filter((row) => row.course_id !== '2cffc43f-b90f-4c6d-a5d1-1fd2a5e14285' ||
        row.source_table === 'partner_lms_enrollments')
    : candidates;
  return [...currentCandidates].sort(compareHeroEnrollments)[0] ?? null;
}
