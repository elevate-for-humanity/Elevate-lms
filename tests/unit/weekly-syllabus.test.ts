import { describe, expect, it } from 'vitest';
import {
  buildWeeklySyllabus,
  resolveSyllabusWeeks,
  DEFAULT_SYLLABUS_WEEKS,
} from '@/lib/lms/weekly-syllabus';

const lessons = (count: number, completedIds = new Set<string>()) =>
  Array.from({ length: count }, (_, i) => ({
    id: `lesson-${i + 1}`,
    title: `Lesson ${i + 1}`,
    completed: completedIds.has(`lesson-${i + 1}`),
  }));

describe('buildWeeklySyllabus — even distribution', () => {
  it('spreads lessons in order across the weeks (16 lessons / 8 weeks = 2 per week)', () => {
    const plan = buildWeeklySyllabus({ lessons: lessons(16), totalWeeks: 8 });
    expect(plan.totalWeeks).toBe(8);
    expect(plan.weeks.map((w) => w.week)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const week of plan.weeks) expect(week.lessons).toHaveLength(2);
    expect(plan.weeks.flatMap((w) => w.lessons.map((l) => l.id))).toEqual(
      lessons(16).map((l) => l.id),
    );
  });

  it('matches the Cosmetology rollout formula on 63 lessons / 8 weeks', () => {
    const input = lessons(63);
    const plan = buildWeeklySyllabus({ lessons: input, totalWeeks: 8 });
    // week = 1 + floor(i * totalWeeks / N) for 0-based lesson index i
    const expectedWeekFor = (i: number) => 1 + Math.floor((i * 8) / 63);
    plan.weeks.forEach((week) => {
      for (const lesson of week.lessons) {
        const index = input.findIndex((l) => l.id === lesson.id);
        expect(week.week).toBe(expectedWeekFor(index));
      }
    });
    // Boundary spot-checks for the formula
    expect(plan.weeks[0].week).toBe(1);
    expect(plan.weeks[0].lessons.map((l) => l.id)).toContain('lesson-1');
    const lastWeek = plan.weeks[plan.weeks.length - 1];
    expect(lastWeek.week).toBe(8);
    expect(lastWeek.lessons.map((l) => l.id)).toContain('lesson-63');
    // Every lesson appears exactly once, in order
    expect(plan.weeks.flatMap((w) => w.lessons)).toHaveLength(63);
  });

  it('handles an uneven split without losing or reordering lessons (10 lessons / 4 weeks)', () => {
    const plan = buildWeeklySyllabus({ lessons: lessons(10), totalWeeks: 4 });
    expect(plan.weeks.map((w) => w.lessons.length)).toEqual([3, 2, 3, 2]);
    expect(plan.weeks.flatMap((w) => w.lessons.map((l) => l.id))).toEqual(
      lessons(10).map((l) => l.id),
    );
  });

  it('drops empty weeks but keeps week numbers when there are fewer lessons than weeks', () => {
    const plan = buildWeeklySyllabus({ lessons: lessons(3), totalWeeks: 8 });
    // i=0 -> week 1, i=1 -> week 1+floor(8/3)=3, i=2 -> week 1+floor(16/3)=6
    expect(plan.weeks.map((w) => w.week)).toEqual([1, 3, 6]);
    expect(plan.weeks.map((w) => w.lessons.map((l) => l.id))).toEqual([
      ['lesson-1'],
      ['lesson-2'],
      ['lesson-3'],
    ]);
    expect(plan.totalWeeks).toBe(8);
  });

  it('handles a single lesson and an empty course', () => {
    expect(buildWeeklySyllabus({ lessons: lessons(1), totalWeeks: 8 }).weeks).toEqual([
      { week: 1, lessons: lessons(1) },
    ]);
    expect(buildWeeklySyllabus({ lessons: [], totalWeeks: 8 })).toEqual({
      totalWeeks: 8,
      weeks: [],
    });
  });

  it('defaults to 8 weeks when totalWeeks is missing or invalid', () => {
    expect(buildWeeklySyllabus({ lessons: lessons(4) }).totalWeeks).toBe(DEFAULT_SYLLABUS_WEEKS);
    expect(buildWeeklySyllabus({ lessons: lessons(4), totalWeeks: null }).totalWeeks).toBe(8);
    expect(buildWeeklySyllabus({ lessons: lessons(4), totalWeeks: 0 }).totalWeeks).toBe(8);
    expect(buildWeeklySyllabus({ lessons: lessons(4), totalWeeks: -3 }).totalWeeks).toBe(8);
    expect(buildWeeklySyllabus({ lessons: lessons(4), totalWeeks: 2.5 }).totalWeeks).toBe(8);
  });

  it('uses defaultWeeks when totalWeeks is not a positive integer', () => {
    expect(
      buildWeeklySyllabus({ lessons: lessons(4), totalWeeks: null, defaultWeeks: 12 }).totalWeeks,
    ).toBe(12);
    expect(
      buildWeeklySyllabus({ lessons: lessons(4), totalWeeks: 6, defaultWeeks: 12 }).totalWeeks,
    ).toBe(6);
    expect(
      buildWeeklySyllabus({ lessons: lessons(4), totalWeeks: null, defaultWeeks: 0 }).totalWeeks,
    ).toBe(8);
  });
});

describe('buildWeeklySyllabus — progress safety', () => {
  it('passes completed flags through untouched', () => {
    const input = lessons(6, new Set(['lesson-2', 'lesson-5']));
    const plan = buildWeeklySyllabus({ lessons: input, totalWeeks: 3 });
    const byId = new Map(plan.weeks.flatMap((w) => w.lessons).map((l) => [l.id, l.completed]));
    expect(byId.get('lesson-2')).toBe(true);
    expect(byId.get('lesson-5')).toBe(true);
    expect(byId.get('lesson-1')).toBe(false);
  });

  it('does not mutate its input', () => {
    const input = lessons(5, new Set(['lesson-3']));
    const snapshot = JSON.parse(JSON.stringify(input));
    const plan = buildWeeklySyllabus({ lessons: input, totalWeeks: 2 });
    expect(input).toEqual(snapshot);
    // Output buckets are new arrays, not the input array
    expect(plan.weeks.flatMap((w) => w.lessons)).not.toBe(input);
  });
});

describe('resolveSyllabusWeeks — resolution order', () => {
  it('prefers course duration_weeks, then pacing weeks, then the 8-week default', () => {
    expect(resolveSyllabusWeeks({ duration_weeks: 52 }, 8)).toBe(52);
    expect(resolveSyllabusWeeks({ duration_weeks: null }, 12)).toBe(12);
    expect(resolveSyllabusWeeks({}, 12)).toBe(12);
    expect(resolveSyllabusWeeks({ duration_weeks: null }, null)).toBe(8);
    expect(resolveSyllabusWeeks({})).toBe(8);
  });

  it('ignores non-positive or non-integer values at each step', () => {
    expect(resolveSyllabusWeeks({ duration_weeks: 0 }, 10)).toBe(10);
    expect(resolveSyllabusWeeks({ duration_weeks: -4 }, null)).toBe(8);
    expect(resolveSyllabusWeeks({ duration_weeks: 7.5 }, null)).toBe(8);
  });
});
