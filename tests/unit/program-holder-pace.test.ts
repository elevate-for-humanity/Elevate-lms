import { describe, expect, it } from 'vitest';
import {
  computePace,
  defaultLessonsPerWeek,
  resolveEnrollmentStartDate,
  resolveLessonsPerWeek,
} from '@/lib/program-holder/pace';

describe('defaultLessonsPerWeek — course divided evenly across 8 weeks', () => {
  it('rounds up so the course always finishes inside 8 weeks', () => {
    expect(defaultLessonsPerWeek(64)).toBe(8);
    expect(defaultLessonsPerWeek(63)).toBe(8);
    expect(defaultLessonsPerWeek(65)).toBe(9);
    expect(defaultLessonsPerWeek(81)).toBe(11);
    expect(defaultLessonsPerWeek(1)).toBe(1);
    expect(defaultLessonsPerWeek(8)).toBe(1);
  });

  it('is 0 when there are no lessons', () => {
    expect(defaultLessonsPerWeek(0)).toBe(0);
    expect(defaultLessonsPerWeek(-4)).toBe(0);
  });
});

describe('resolveLessonsPerWeek', () => {
  it('uses the holder target when one is set', () => {
    expect(resolveLessonsPerWeek(63, 5)).toBe(5);
    expect(resolveLessonsPerWeek(63, 20)).toBe(20);
  });

  it('falls back to the default for missing or invalid targets', () => {
    expect(resolveLessonsPerWeek(63, null)).toBe(8);
    expect(resolveLessonsPerWeek(63, undefined)).toBe(8);
    expect(resolveLessonsPerWeek(63, 0)).toBe(8);
    expect(resolveLessonsPerWeek(63, -2)).toBe(8);
  });
});

describe('resolveEnrollmentStartDate', () => {
  it('prefers training_start_date, then start_date, then created_at', () => {
    expect(
      resolveEnrollmentStartDate({
        training_start_date: '2027-01-04',
        start_date: '2026-12-01',
        created_at: '2026-11-01T00:00:00Z',
      }),
    ).toBe('2027-01-04');
    expect(
      resolveEnrollmentStartDate({
        training_start_date: null,
        start_date: '2026-12-01',
        created_at: '2026-11-01T00:00:00Z',
      }),
    ).toBe('2026-12-01');
    expect(
      resolveEnrollmentStartDate({ training_start_date: null, start_date: null, created_at: '2026-11-01T10:30:00Z' }),
    ).toBe('2026-11-01');
    expect(resolveEnrollmentStartDate({})).toBeNull();
    expect(resolveEnrollmentStartDate({ training_start_date: 'not-a-date' })).toBeNull();
  });
});

describe('computePace — default 8-week schedule', () => {
  const start = '2026-01-05';

  it('builds an 8-week schedule for a non-divisible lesson count (63 lessons)', () => {
    const pace = computePace({ totalLessons: 63, startDate: start, today: start });
    expect(pace.isHolderSet).toBe(false);
    expect(pace.lessonsPerWeek).toBe(8);
    expect(pace.scheduleWeeks).toBe(8);
    expect(pace.schedule.map((week) => week.dueCumulative)).toEqual([8, 16, 24, 32, 40, 48, 56, 63]);
    // Final week carries only the remainder.
    expect(pace.schedule[7].dueThisWeek).toBe(7);
    expect(pace.schedule.reduce((sum, week) => sum + week.dueThisWeek, 0)).toBe(63);
  });

  it('builds an even schedule when the count divides exactly (64 lessons)', () => {
    const pace = computePace({ totalLessons: 64, startDate: start, today: start });
    expect(pace.schedule.map((week) => week.dueThisWeek)).toEqual([8, 8, 8, 8, 8, 8, 8, 8]);
  });

  it('handles the 81-lesson combined course (63 + 18) inside 8 weeks', () => {
    const pace = computePace({ totalLessons: 81, startDate: start, today: start });
    expect(pace.lessonsPerWeek).toBe(11);
    expect(pace.scheduleWeeks).toBe(8);
    expect(pace.schedule[7].dueCumulative).toBe(81);
    expect(pace.schedule[7].dueThisWeek).toBe(4);
  });

  it('anchors week 1 on the enrollment start date', () => {
    const pace = computePace({ totalLessons: 63, startDate: start, today: '2026-01-11' });
    expect(pace.currentWeek).toBe(1);
    expect(pace.currentWeekWindow).toEqual({ start: '2026-01-05', end: '2026-01-12' });
    expect(pace.dueThisWeek).toBe(8);
    expect(pace.dueByEndOfCurrentWeek).toBe(8);
    expect(pace.schedule[0].startsOn).toBe('2026-01-05');
    expect(pace.schedule[0].endsOn).toBe('2026-01-12');
  });

  it('advances to week 2 on day 8 with cumulative dues', () => {
    const pace = computePace({ totalLessons: 63, startDate: start, today: '2026-01-12' });
    expect(pace.currentWeek).toBe(2);
    expect(pace.currentWeekWindow).toEqual({ start: '2026-01-12', end: '2026-01-19' });
    expect(pace.dueThisWeek).toBe(8);
    expect(pace.dueByEndOfCurrentWeek).toBe(16);
  });

  it('reports nothing due before the start date', () => {
    const pace = computePace({ totalLessons: 63, startDate: start, today: '2026-01-04' });
    expect(pace.status).toBe('not_started');
    expect(pace.currentWeek).toBe(0);
    expect(pace.dueThisWeek).toBe(0);
    expect(pace.dueByEndOfCurrentWeek).toBe(0);
    expect(pace.currentWeekWindow).toBeNull();
  });

  it('reports everything due after the 8-week schedule runs out', () => {
    const pace = computePace({ totalLessons: 63, startDate: start, today: '2026-03-09' });
    expect(pace.status).toBe('past_schedule');
    expect(pace.currentWeek).toBe(10);
    expect(pace.dueByEndOfCurrentWeek).toBe(63);
    expect(pace.dueThisWeek).toBe(0);
    // The completion window still tracks the current anchored week.
    expect(pace.currentWeekWindow).toEqual({ start: '2026-03-09', end: '2026-03-16' });
  });

  it('keeps the schedule but no anchoring without a start date', () => {
    const pace = computePace({ totalLessons: 63, startDate: null, today: '2026-01-05' });
    expect(pace.status).toBe('no_start_date');
    expect(pace.scheduleWeeks).toBe(8);
    expect(pace.schedule[0].startsOn).toBeNull();
    expect(pace.dueThisWeek).toBe(0);
    expect(pace.dueByEndOfCurrentWeek).toBe(0);
  });

  it('reports no_lessons for an empty course', () => {
    const pace = computePace({ totalLessons: 0, startDate: start, today: start });
    expect(pace.status).toBe('no_lessons');
    expect(pace.lessonsPerWeek).toBe(0);
    expect(pace.schedule).toEqual([]);
    expect(pace.dueThisWeek).toBe(0);
  });
});

describe('computePace — holder override', () => {
  const start = '2026-01-05';

  it('replaces the default and stretches the schedule to fit', () => {
    const pace = computePace({ totalLessons: 63, holderLessonsPerWeek: 5, startDate: start, today: start });
    expect(pace.isHolderSet).toBe(true);
    expect(pace.lessonsPerWeek).toBe(5);
    expect(pace.defaultLessonsPerWeek).toBe(8);
    expect(pace.scheduleWeeks).toBe(13);
    expect(pace.schedule[12].dueCumulative).toBe(63);
    expect(pace.schedule[12].dueThisWeek).toBe(3);
    expect(pace.dueThisWeek).toBe(5);
  });

  it('compresses the schedule when the holder sets a faster pace', () => {
    const pace = computePace({ totalLessons: 63, holderLessonsPerWeek: 21, startDate: start, today: '2026-01-19' });
    expect(pace.scheduleWeeks).toBe(3);
    expect(pace.currentWeek).toBe(3);
    expect(pace.dueByEndOfCurrentWeek).toBe(63);
    expect(pace.dueThisWeek).toBe(21);
  });

  it('is past schedule only after the holder-paced schedule ends', () => {
    const pace = computePace({ totalLessons: 10, holderLessonsPerWeek: 5, startDate: start, today: '2026-01-19' });
    expect(pace.scheduleWeeks).toBe(2);
    expect(pace.status).toBe('past_schedule');
    expect(pace.dueByEndOfCurrentWeek).toBe(10);
  });
});
