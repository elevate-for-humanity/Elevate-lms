import { describe, expect, it } from 'vitest';
import {
  evaluateCourseCompleteness,
  isBareCodeObjective,
  type CompletenessLesson,
} from '@/lib/lms/course-completeness';

function lesson(overrides: Partial<CompletenessLesson> = {}): CompletenessLesson {
  return {
    id: 'l1',
    title: 'Lesson 1',
    is_published: true,
    duration_minutes: 30,
    lesson_type: 'content',
    quiz_questions: null,
    learning_objectives: ['Explain the concept in plain language'],
    passing_score: null,
    ...overrides,
  };
}

describe('course completeness evaluation (C1)', () => {
  it('a fully built course with an assignment is complete', () => {
    const result = evaluateCourseCompleteness({
      lessons: [lesson(), lesson({ id: 'l2', lesson_type: 'quiz', quiz_questions: [{ q: 1 }], passing_score: 80 })],
      assignments: [{ id: 'a1' }],
    });
    expect(result.complete).toBe(true);
    expect(result.gaps).toEqual([]);
    expect(result.assignmentsVisible).toBe(1);
    expect(result.assessments[0].questionCount).toBe(1);
  });

  it('an archived-style course with all lessons unpublished is incomplete with named gaps', () => {
    // The Bookkeeping & QuickBooks Certified User shape: 63 lessons, 0 published.
    const lessons = Array.from({ length: 63 }, (_, i) =>
      lesson({ id: `l${i}`, is_published: false, duration_minutes: 0 }),
    );
    const result = evaluateCourseCompleteness({ lessons, assignments: [] });
    expect(result.complete).toBe(false);
    expect(result.gaps).toContain('63 of 63 lessons unpublished');
    expect(result.gaps).toContain('63 lessons with zero duration');
    expect(result.gaps).toContain('No assignments');
  });

  it('a zero-question assessment is a named gap; a missing passing score is only a warning', () => {
    const result = evaluateCourseCompleteness({
      lessons: [lesson({ lesson_type: 'checkpoint', quiz_questions: [], title: 'Lesson 13 Review' })],
      assignments: [{ id: 'a1' }],
    });
    expect(result.complete).toBe(false);
    expect(result.gaps).toContain('Assessment "Lesson 13 Review" has no saved questions');
    expect(result.warnings.some((w) => w.includes('no configured passing score'))).toBe(true);
  });

  it('bare-code objectives are flagged; written objectives are not', () => {
    expect(isBareCodeObjective('3.4.1–3.4.4')).toBe(true);
    expect(isBareCodeObjective('Explain fractions and decimals')).toBe(false);
    const result = evaluateCourseCompleteness({
      lessons: [lesson({ learning_objectives: ['3.4.1', '3.4.2'] })],
      assignments: [{ id: 'a1' }],
    });
    expect(result.gaps.some((g) => g.includes('bare codes'))).toBe(true);
  });

  it('a course with no lessons at all reports the empty-course gap', () => {
    const result = evaluateCourseCompleteness({ lessons: [], assignments: [{ id: 'a1' }] });
    expect(result.complete).toBe(false);
    expect(result.gaps).toContain('No lessons');
  });
});
