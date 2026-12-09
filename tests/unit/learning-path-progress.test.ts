// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  computeLearningPathProgress,
  getLearningPathProgress,
  resolveLearningPathCourseIds,
} from '@/lib/lms/learning-path-progress';

type Row = Record<string, unknown>;

const tables: Record<string, Row[]> = {
  courses: [
    { id: 'course-hvac', program_id: 'program-hvac' },
    { id: 'course-other', program_id: 'program-other' },
  ],
  course_lessons: [
    { id: 'l1', course_id: 'course-hvac', is_published: true },
    { id: 'l2', course_id: 'course-hvac', is_published: true },
    { id: 'l3', course_id: 'course-hvac', is_published: true },
    { id: 'l4', course_id: 'course-hvac', is_published: false },
    { id: 'l5', course_id: 'course-other', is_published: true },
  ],
  lesson_progress: [
    { user_id: 'user-1', lesson_id: 'l1', completed_at: '2026-12-01T00:00:00Z' },
    { user_id: 'user-1', lesson_id: 'l2', completed_at: '2026-12-02T00:00:00Z' },
    { user_id: 'user-1', lesson_id: 'l3', completed_at: null },
    { user_id: 'user-2', lesson_id: 'l3', completed_at: '2026-12-02T00:00:00Z' },
  ],
};

function database() {
  return {
    from(table: string) {
      const predicates: ((row: Row) => boolean)[] = [];
      const query: any = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          predicates.push((row) => row[column] === value);
          return query;
        },
        in: (column: string, values: unknown[]) => {
          predicates.push((row) => values.includes(row[column]));
          return query;
        },
        not: (column: string, _op: string, value: unknown) => {
          predicates.push((row) => row[column] !== value && row[column] !== undefined);
          return query;
        },
        then(resolve: (value: unknown) => void) {
          const rows = (tables[table] ?? []).filter((row) => predicates.every((p) => p(row)));
          resolve({ data: rows, error: null });
        },
      };
      return query;
    },
  };
}

const db = database() as any;

describe('resolveLearningPathCourseIds', () => {
  it('prefers an explicit course_id entry over program expansion', async () => {
    const ids = await resolveLearningPathCourseIds(db, [
      { name: 'EPA', program_id: 'program-hvac', course_id: 'course-hvac' },
    ]);
    expect(ids).toEqual(['course-hvac']);
  });

  it('expands a program_id entry to the program courses', async () => {
    const ids = await resolveLearningPathCourseIds(db, [{ program_id: 'program-other' }]);
    expect(ids).toEqual(['course-other']);
  });

  it('returns nothing for malformed programs payloads', async () => {
    expect(await resolveLearningPathCourseIds(db, null)).toEqual([]);
    expect(await resolveLearningPathCourseIds(db, 'nope')).toEqual([]);
    expect(await resolveLearningPathCourseIds(db, [{ name: 'x' }])).toEqual([]);
  });
});

describe('computeLearningPathProgress', () => {
  it('derives one percentage from published-lesson completions only', async () => {
    const progress = await computeLearningPathProgress(db, 'user-1', ['course-hvac']);
    // 3 published lessons (l4 is unpublished), 2 completed (l3 has no completed_at).
    expect(progress.totalLessons).toBe(3);
    expect(progress.completedLessons).toBe(2);
    expect(progress.progressPercentage).toBe(66.7);
    expect(progress.courses).toEqual([
      { courseId: 'course-hvac', totalLessons: 3, completedLessons: 2 },
    ]);
  });

  it('is zero for a learner with no completions and for an empty path', async () => {
    const progress = await computeLearningPathProgress(db, 'user-9', ['course-hvac']);
    expect(progress.progressPercentage).toBe(0);
    expect(progress.completedLessons).toBe(0);
    const empty = await computeLearningPathProgress(db, 'user-1', []);
    expect(empty).toMatchObject({ totalLessons: 0, completedLessons: 0, progressPercentage: 0 });
  });
});

describe('getLearningPathProgress', () => {
  it('resolves and computes in one call (EPA 608 path shape)', async () => {
    const progress = await getLearningPathProgress(db, 'user-1', [
      {
        name: 'EPA 608 Technician Certification',
        program_id: 'program-hvac',
        course_id: 'course-hvac',
        duration_weeks: 6,
      },
    ]);
    expect(progress.progressPercentage).toBe(66.7);
  });
});
