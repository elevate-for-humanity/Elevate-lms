import { describe, expect, it } from 'vitest';
import { resolveCourseEntryLinks } from '@/lib/lms/resolve-course-entry-links';

function mockDb(
  lessons: { id: string; order_index: number; is_published?: boolean }[],
  progress: { lesson_id: string; completed: boolean }[] = [],
  workbookSlug?: string,
) {
  // Rows as the real query returns them: resolveCourseEntryLinks selects
  // id, course_id, order_index, is_published, and the shared navigation
  // ordering (lib/lms/lesson-navigation) requires course_id + is_published.
  lessons = lessons.map((lesson) => ({
    course_id: 'course-1',
    is_published: true,
    ...lesson,
  }));
  return {
    from(table: string) {
      if (table === 'courses')
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { program_id: workbookSlug ? 'program-1' : null },
                error: null,
              }),
            }),
          }),
        };
      if (table === 'digital_workbooks')
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { slug: workbookSlug }, error: null }),
              }),
            }),
          }),
        };
      if (table === 'course_lessons') {
        return {
          select: () => ({
            eq: () => ({
              eq: (field: string, value: boolean) => ({
                order: async () => ({
                  data: lessons.filter(lesson => field === 'is_published' && (lesson.is_published ?? true) === value).map(lesson => ({ ...lesson, course_id: 'course-1', is_published: lesson.is_published ?? true })),
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'lesson_progress') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                in: async () => ({ data: progress, error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  } as never;
}

describe('resolveCourseEntryLinks', () => {
  it('opens the account-saved workbook for an assigned program', async () => {
    const links = await resolveCourseEntryLinks(
      mockDb([{ id: 'lesson-a', order_index: 1 }], [], 'prestige-elevation-cosmetology'),
      'course-1',
    );
    expect(links.workbookHref).toBe('/workbooks/prestige-elevation-cosmetology');
    expect(links.continueHref).toBe('/lms/courses/course-1/lessons/lesson-a');
  });
  it('skips draft lessons in the workbook fallback and learner continuation', async () => {
    const links = await resolveCourseEntryLinks(mockDb([
      { id: 'draft', order_index: 1, is_published: false },
      { id: 'done', order_index: 2, is_published: true },
      { id: 'next', order_index: 3, is_published: true },
    ], [{ lesson_id: 'done', completed: true }]), 'course-1', 'learner');
    expect(links.workbookHref).toContain('/lessons/done?activity=reading');
    expect(links.continueHref).toContain('/lessons/next');
  });
  it('links workbook to first lesson reading tab', async () => {
    const courseId = 'course-1';
    const links = await resolveCourseEntryLinks(
      mockDb([
        { id: 'lesson-a', order_index: 1 },
        { id: 'lesson-b', order_index: 2 },
      ]),
      courseId,
    );

    expect(links.courseHref).toBe(`/lms/courses/${courseId}`);
    expect(links.workbookHref).toBe(`/lms/courses/${courseId}/lessons/lesson-a?activity=reading`);
    expect(links.continueHref).toBe(`/lms/courses/${courseId}/lessons/lesson-a`);
  });

  it('continues at next incomplete lesson for learner', async () => {
    const courseId = 'course-1';
    const links = await resolveCourseEntryLinks(
      mockDb(
        [
          { id: 'lesson-a', order_index: 1 },
          { id: 'lesson-b', order_index: 2 },
        ],
        [{ lesson_id: 'lesson-a', completed: true }],
      ),
      courseId,
      'user-1',
    );

    expect(links.continueHref).toBe(`/lms/courses/${courseId}/lessons/lesson-b`);
  });
});
