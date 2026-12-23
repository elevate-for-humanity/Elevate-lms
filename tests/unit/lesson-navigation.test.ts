import { describe, it, expect } from 'vitest';
import { getLessonNavigation } from '../../lib/lms/lesson-navigation';

const lessons = [
  {
    id: 'lesson-1',
    course_id: 'intuit',
    order_index: 1,
    is_published: true,
  },
  {
    id: 'lesson-2',
    course_id: 'intuit',
    order_index: 2,
    is_published: true,
  },
  {
    id: 'legacy-lesson',
    course_id: 'legacy',
    order_index: 2,
    is_published: true,
  },
  {
    id: 'draft-lesson',
    course_id: 'intuit',
    order_index: 3,
    is_published: false,
  },
];

describe('Bookkeeping lesson navigation', () => {
  it('advances to the correct next lesson', () => {
    const result = getLessonNavigation(lessons, 'intuit', 'lesson-1');

    expect(result.next?.id).toBe('lesson-2');
  });

  it('excludes legacy and unpublished lessons', () => {
    const result = getLessonNavigation(lessons, 'intuit', 'lesson-2');

    expect(result.next).toBeNull();
    expect(result.total).toBe(2);
  });

  it('recognizes the final lesson', () => {
    expect(
      getLessonNavigation(lessons, 'intuit', 'lesson-2').isLastLesson,
    ).toBe(true);
  });

  it('rejects a legacy lesson', () => {
    expect(() =>
      getLessonNavigation(lessons, 'intuit', 'legacy-lesson'),
    ).toThrow();
  });
});
