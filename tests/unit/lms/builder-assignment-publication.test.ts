import { describe, expect, it, vi } from 'vitest';
import { persistBuilderAssignments } from '@/lib/course-builder/publish-standard';
import { checkRequiredLessonWork } from '@/lib/lms/lesson-requirements';
import type { ProgramBuilderTemplate } from '@/lib/course-builder/schema';

vi.mock('@/lib/admin/audit-log', () => ({ logAdminAudit: vi.fn(), AdminAction: {} }));

type Row = Record<string, unknown>;
const input = { userId: 'user-1', lessonId: 'lesson-1', courseId: 'course-1' };

// Reflect the assignment submission_type CHECK in the QA and production contract.
function makeDb() {
  const rows: Row[] = [];
  const submissions: Row[] = [];
  const tables: Record<string, Row[]> = {
    course_lessons: [{ id: input.lessonId, slug: 'lesson', course_id: input.courseId }],
    assignments: rows,
    assignment_submissions: submissions,
  };
  const db = {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      const matching = () => tables[table].filter((row) => filters.every((f) => f(row)));
      const chain = {
        select: () => chain,
        eq: (key: string, value: unknown) => {
          filters.push((row) => row[key] === value);
          return chain;
        },
        in: (key: string, values: unknown[]) => {
          filters.push((row) => values.includes(row[key]));
          return chain;
        },
        or: () => chain,
        maybeSingle: () => Promise.resolve({ data: matching()[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
          Promise.resolve({ data: matching(), error: null }).then(resolve, reject),
        insert: (row: Row) => {
          if (row.submission_type !== null &&
              !['file', 'text', 'url', 'multiple'].includes(String(row.submission_type))) {
            return Promise.resolve({ error: { message: 'submission_type check constraint' } });
          }
          rows.push({ ...row, id: 'a' + (rows.length + 1) });
          return Promise.resolve({ error: null });
        },
      };
      return chain;
    },
  } as never;
  return { db, rows, submissions };
}

describe('builder assignment publication to required lesson work', () => {
  it.each([
    ['link', 'url'],
    ['mixed', 'multiple'],
    ['text', 'text'],
    ['file', 'file'],
    [undefined, null],
  ])('persists required %s work and enforces its submission', async (type, stored) => {
    const { db, rows, submissions } = makeDb();
    const template = {
      slug: 'course',
      modules: [{ lessons: [{
        slug: 'lesson', title: 'Lesson',
        assignments: [
          { title: 'Required', required: true, submissionType: type },
          { title: 'Optional', required: false, submissionType: type },
        ],
      }] }],
    } as unknown as ProgramBuilderTemplate;

    expect(await persistBuilderAssignments(db, template, input.courseId))
      .toEqual({ created: 1, warnings: [] });
    expect(rows[0].submission_type).toBe(stored);
    expect(await checkRequiredLessonWork(db, input)).toEqual({
      allowed: false, missing: [{ id: 'a1', title: 'Required' }], failedOpen: false,
    });
    expect(await persistBuilderAssignments(db, template, input.courseId))
      .toEqual({ created: 0, warnings: [] });
    expect(rows).toHaveLength(1);
    submissions.push({ assignment_id: 'a1', submitted_at: null });
    expect((await checkRequiredLessonWork(db, input)).allowed).toBe(false);
    submissions[0].submitted_at = '2026-12-04T00:00:00Z';
    expect((await checkRequiredLessonWork(db, input)).allowed).toBe(true);
  });
});
