import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  loadCourseCompletenessReport,
  loadProgramDeliveryInventory,
} from '@/lib/admin/course-completeness-report';

type Row = Record<string, unknown>;
function database(data: Record<string, Row[]>, failedTable?: string) {
  const calls: Array<{ table: string; from: number; to: number }> = [];
  const db = {
    from(table: string) {
      let values = data[table] ?? [];
      const query = {
        select: () => query,
        order: () => query,
        eq(key: string, value: unknown) {
          values = values.filter((row) => row[key] === value);
          return query;
        },
        is(key: string, value: unknown) {
          values = values.filter((row) => row[key] === value);
          return query;
        },
        in(key: string, ids: unknown[]) {
          values = values.filter((row) => ids.includes(row[key]));
          return query;
        },
        async range(from: number, to: number) {
          calls.push({ table, from, to });
          return failedTable === table
            ? { data: null, error: new Error(`Unable to read ${table}`) }
            : { data: values.slice(from, to + 1), error: null };
        },
      };
      return query;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}
const course = {
  id: 'course-1',
  title: 'Business',
  status: 'published',
  is_active: true,
  program_id: 'program-1',
};
const base = () => ({
  courses: [course],
  programs: [{ id: 'program-1', title: 'Business program' }],
  course_enrollments: [],
  assignments: [
    {
      id: 'a',
      course_id: 'course-1',
      title: 'Budget',
      instructions: 'Submit the budget and show working',
    },
  ],
  digital_workbook_sections: [
    { id: 's', lesson_id: 'lesson-500' },
    { id: 'unrelated', lesson_id: 'another-course-lesson' },
    { id: 'unlinked', lesson_id: null },
  ],
  course_lessons: Array.from({ length: 501 }, (_, i) => ({
    id: `lesson-${i}`,
    course_id: 'course-1',
    title: `Lesson ${i}`,
    is_published: true,
    duration_minutes: 15,
    lesson_type: 'lesson',
    quiz_questions: [],
    learning_objectives: ['Explain the result'],
    passing_score: null,
    content_json: {
      experience: { knowledgeChecks: [{ prompt: 'Which decision?', options: ['A', 'B'] }] },
    },
  })),
});

describe('course learning-evidence report loading', () => {
  it('loads evidence after the first page and exposes it through the existing report without changing the basic gate', async () => {
    const { db, calls } = database(base());
    const [result] = await loadCourseCompletenessReport(db, 'course-1');
    expect(result.completeness.complete).toBe(true);
    expect(result.learningExperience).toMatchObject({
      publishedLessons: 501,
      interactiveLessons: 501,
      linkedWorkbookSections: 1,
      meaningfulAssignments: 1,
      runtimeVerification: 'required',
    });
    expect(calls).toContainEqual({ table: 'course_lessons', from: 500, to: 999 });
  });

  it.each(['programs', 'course_lessons', 'assignments', 'digital_workbook_sections'])(
    'fails closed when %s cannot be read rather than showing an empty passing inventory',
    async (failedTable) => {
      const { db } = database(base(), failedTable);
      await expect(loadCourseCompletenessReport(db)).rejects.toThrow(
        `Unable to read ${failedTable}`,
      );
    },
  );

  it('returns no evidence for an unknown course record', async () => {
    const { db } = database(base());
    expect(await loadCourseCompletenessReport(db, 'missing')).toEqual([]);
  });
});

describe('catalog delivery inventory loading', () => {
  it('loads catalog programs beyond page one even when no courses exist', async () => {
    const programs = Array.from({ length: 501 }, (_, i) => ({
      id: `program-${i}`,
      title: `Program ${i}`,
      slug: `program-${i}`,
      status: 'published',
      is_active: true,
      archived_at: null,
      delivery_model: 'internal_lms',
      has_lms_course: true,
    }));
    programs.push({ ...programs[0], id: 'archived', status: 'archived' });
    const { db, calls } = database({ programs, courses: [] });
    const result = await loadProgramDeliveryInventory(db);
    expect(result).toHaveLength(501);
    expect(result[500]).toMatchObject({
      programId: 'program-500',
      linkedActiveCourses: 0,
      disposition: 'internal-course-review',
    });
    expect(calls).toContainEqual({ table: 'programs', from: 500, to: 999 });
  });
  it.each(['programs', 'courses', 'program_courses'])(
    'does not report a passing inventory when %s fails',
    async (failedTable) => {
      const { db } = database({ programs: [], courses: [] }, failedTable);
      await expect(loadProgramDeliveryInventory(db)).rejects.toThrow(
        `Unable to read ${failedTable}`,
      );
    },
  );
  it('paginates bridge links and counts the canonical shared course reached on page two', async () => {
    const programs = [
      {
        id: 'program-shared',
        title: 'Shared program',
        slug: 'shared-program',
        status: 'published',
        is_active: true,
        archived_at: null,
        delivery_model: 'internal_lms',
        has_lms_course: true,
      },
    ];
    const program_courses = Array.from({ length: 500 }, (_, i) => ({
      id: `legacy-${i}`,
      program_id: 'program-shared',
      course_id: `legacy-course-${i}`,
    }));
    program_courses.push({ id: 'valid-link', program_id: 'program-shared', course_id: 'course-1' });
    const { db, calls } = database({
      programs,
      courses: [{ ...course, program_id: 'different-owner' }],
      program_courses,
    });
    const [result] = await loadProgramDeliveryInventory(db);
    expect(result).toMatchObject({
      linkedActiveCourses: 1,
      linkedPublishedCourses: 1,
      disposition: 'linked-course-review',
    });
    expect(calls).toContainEqual({ table: 'program_courses', from: 500, to: 999 });
  });
});
