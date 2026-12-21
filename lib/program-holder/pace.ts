/**
 * Weekly pace computation for program-holder students (Phase 3).
 *
 * Pure module — no I/O, no Date.now(); the caller passes `today` so the
 * weekly digest (a later phase) and unit tests share exactly the math the
 * holder portal renders.
 *
 * Rules (Elizabeth's spec, Dec 17, 2026):
 * - When the holder sets nothing, the system default divides the course's
 *   published lessons evenly across 8 weeks. "Evenly" is implemented as a
 *   flat per-week target of ceil(total / 8) lessons: every week carries the
 *   same target and the final week carries only the remainder, so a course
 *   always finishes inside the 8-week window (63 lessons -> 8/week, done in
 *   week 8 with 7 due; 81 lessons -> 11/week, done in week 8 with 4 due).
 * - A holder-set target (lessons per week, per enrollment) replaces the
 *   default wholesale; the schedule then runs ceil(total / target) weeks.
 * - Week 1 is anchored on the enrollment start date: week N covers the
 *   7-day window [start + 7*(N-1), start + 7*N). All arithmetic is on
 *   date-only strings (YYYY-MM-DD, UTC) so results never depend on the
 *   server's timezone.
 */

export const PACE_WEEKS = 8;

export type PaceWeek = {
  /** 1-based week number. */
  week: number;
  /** Inclusive first day of the week (YYYY-MM-DD), null without a start date. */
  startsOn: string | null;
  /** Exclusive day after the week ends (YYYY-MM-DD), null without a start date. */
  endsOn: string | null;
  /** Lessons that come due during this week. */
  dueThisWeek: number;
  /** Lessons due in total by the end of this week. */
  dueCumulative: number;
};

export type PaceStatus = 'no_lessons' | 'no_start_date' | 'not_started' | 'in_progress' | 'past_schedule';

export type PaceComputation = {
  totalLessons: number;
  /** System default lessons/week (ceil(total / 8)); 0 when there are no lessons. */
  defaultLessonsPerWeek: number;
  /** Effective lessons/week: the holder target when set, else the default. */
  lessonsPerWeek: number;
  /** True when a holder-set target is in effect. */
  isHolderSet: boolean;
  /** Enrollment start date (YYYY-MM-DD) the schedule is anchored on, or null. */
  startDate: string | null;
  /** Number of weeks in the schedule at the effective pace. */
  scheduleWeeks: number;
  schedule: PaceWeek[];
  /**
   * Week containing `today` (1-based). 0 before the start date; grows past
   * scheduleWeeks once the schedule has run out.
   */
  currentWeek: number;
  /** Lessons due by the end of the current week (total once past the schedule). */
  dueByEndOfCurrentWeek: number;
  /** Lessons that come due during the current week; 0 outside the schedule. */
  dueThisWeek: number;
  /** [start, end) date-only window of the current week; null before the start date. */
  currentWeekWindow: { start: string; end: string } | null;
  status: PaceStatus;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}/;
const DAY_MS = 86_400_000;

/** Normalize a date / datetime / Date value to a YYYY-MM-DD (UTC) string. */
export function toDateOnly(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!DATE_ONLY.test(trimmed)) return null;
  const dateOnly = trimmed.slice(0, 10);
  return Number.isNaN(Date.parse(`${dateOnly}T00:00:00Z`)) ? null : dateOnly;
}

function addDays(dateOnly: string, days: number): string {
  return new Date(Date.parse(`${dateOnly}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function diffDays(fromDateOnly: string, toDateOnly: string): number {
  return Math.round(
    (Date.parse(`${toDateOnly}T00:00:00Z`) - Date.parse(`${fromDateOnly}T00:00:00Z`)) / DAY_MS,
  );
}

/**
 * Enrollment start for pacing: the training start the holder sees first,
 * then the generic start date, then the enrollment's creation date.
 */
export function resolveEnrollmentStartDate(enrollment: {
  training_start_date?: unknown;
  start_date?: unknown;
  created_at?: unknown;
}): string | null {
  return (
    toDateOnly(enrollment.training_start_date) ??
    toDateOnly(enrollment.start_date) ??
    toDateOnly(enrollment.created_at)
  );
}

/** System default pace: the course divided evenly across PACE_WEEKS weeks. */
export function defaultLessonsPerWeek(totalLessons: number): number {
  if (!Number.isFinite(totalLessons) || totalLessons <= 0) return 0;
  return Math.ceil(totalLessons / PACE_WEEKS);
}

/** Effective pace: a valid holder target wins; anything else falls back to the default. */
export function resolveLessonsPerWeek(totalLessons: number, holderLessonsPerWeek?: number | null): number {
  if (
    typeof holderLessonsPerWeek === 'number' &&
    Number.isFinite(holderLessonsPerWeek) &&
    holderLessonsPerWeek > 0
  ) {
    return holderLessonsPerWeek;
  }
  return defaultLessonsPerWeek(totalLessons);
}

export function computePace(input: {
  totalLessons: number;
  holderLessonsPerWeek?: number | null;
  startDate?: string | null;
  today: string;
}): PaceComputation {
  const totalLessons = Math.max(0, Math.floor(Number(input.totalLessons) || 0));
  const isHolderSet =
    typeof input.holderLessonsPerWeek === 'number' &&
    Number.isFinite(input.holderLessonsPerWeek) &&
    input.holderLessonsPerWeek > 0;
  const lessonsPerWeek = resolveLessonsPerWeek(totalLessons, input.holderLessonsPerWeek);
  const startDate = toDateOnly(input.startDate);
  const today = toDateOnly(input.today) ?? new Date().toISOString().slice(0, 10);

  const scheduleWeeks =
    totalLessons > 0 && lessonsPerWeek > 0 ? Math.ceil(totalLessons / lessonsPerWeek) : 0;

  // Cumulative due by the end of week N. Ceil keeps due counts whole even
  // for a fractional holder target; for the integer default it is exact.
  const dueCumulativeAt = (week: number): number => {
    if (week <= 0 || totalLessons === 0) return 0;
    return Math.min(totalLessons, Math.ceil(lessonsPerWeek * week));
  };

  const schedule: PaceWeek[] = [];
  for (let week = 1; week <= scheduleWeeks; week += 1) {
    const dueCumulative = dueCumulativeAt(week);
    schedule.push({
      week,
      startsOn: startDate ? addDays(startDate, (week - 1) * 7) : null,
      endsOn: startDate ? addDays(startDate, week * 7) : null,
      dueThisWeek: dueCumulative - dueCumulativeAt(week - 1),
      dueCumulative,
    });
  }

  let status: PaceStatus = 'in_progress';
  let currentWeek = 0;
  let currentWeekWindow: PaceComputation['currentWeekWindow'] = null;
  if (totalLessons === 0) {
    status = 'no_lessons';
  } else if (!startDate) {
    status = 'no_start_date';
  } else {
    const elapsed = diffDays(startDate, today);
    if (elapsed < 0) {
      status = 'not_started';
      currentWeek = 0;
    } else {
      currentWeek = Math.floor(elapsed / 7) + 1;
      const windowStart = addDays(startDate, (currentWeek - 1) * 7);
      currentWeekWindow = { start: windowStart, end: addDays(windowStart, 7) };
      status = currentWeek > scheduleWeeks ? 'past_schedule' : 'in_progress';
    }
  }

  const dueByEndOfCurrentWeek =
    status === 'past_schedule'
      ? totalLessons
      : dueCumulativeAt(Math.min(currentWeek, scheduleWeeks));
  const dueThisWeek =
    currentWeek >= 1 && currentWeek <= scheduleWeeks
      ? dueCumulativeAt(currentWeek) - dueCumulativeAt(currentWeek - 1)
      : 0;

  return {
    totalLessons,
    defaultLessonsPerWeek: defaultLessonsPerWeek(totalLessons),
    lessonsPerWeek,
    isHolderSet,
    startDate,
    scheduleWeeks,
    schedule,
    currentWeek,
    dueByEndOfCurrentWeek,
    dueThisWeek,
    currentWeekWindow,
    status,
  };
}
