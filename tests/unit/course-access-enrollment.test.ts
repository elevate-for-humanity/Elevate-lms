import { describe, expect, it } from 'vitest';
import { userHasCourseAccess } from '@/lib/lms/course-access';

/**
 * userHasCourseAccess backs the direct-URL course resolution (X1) on the
 * course landing and lesson pages. Dec 14, 2026 regression: it queried
 * course_enrollments by `user_id`, a column that table does not have (it
 * keys on `student_id`), so PostgREST errored, data was null, and a
 * learner enrolled only through a course_enrollments row still 404'd on
 * any course whose status was not exactly 'published'.
 */
function adminDb(rows: Record<string, unknown[]>) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  return {
    calls,
    from(table: string) {
      const query: any = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          calls.push({ table, method: 'eq', args: [key, value] });
          return query;
        },
        is: (key: string, value: unknown) => {
          calls.push({ table, method: 'is', args: [key, value] });
          return query;
        },
        in: (key: string, value: unknown) => {
          calls.push({ table, method: 'in', args: [key, value] });
          return query;
        },
        or: (clause: string) => {
          calls.push({ table, method: 'or', args: [clause] });
          return query;
        },
        limit: () => query,
        then: (resolve: any) => resolve({ data: rows[table] ?? [], error: null }),
      };
      return query;
    },
  };
}

const course = { id: 'course-1', program_id: 'program-1' };

describe('userHasCourseAccess enrollment evidence', () => {
  it('admits a learner enrolled only through course_enrollments, keyed by student_id', async () => {
    const db = adminDb({ course_enrollments: [{ id: 'direct-row' }] });
    await expect(userHasCourseAccess(db as never, 'learner-1', course)).resolves.toBe(true);
    const directCalls = db.calls.filter((call) => call.table === 'course_enrollments');
    expect(directCalls).toContainEqual({
      table: 'course_enrollments',
      method: 'eq',
      args: ['student_id', 'learner-1'],
    });
    expect(
      directCalls.some((call) => call.method === 'eq' && call.args[0] === 'user_id'),
    ).toBe(false);
    expect(directCalls).toContainEqual({
      table: 'course_enrollments',
      method: 'is',
      args: ['revoked_at', null],
    });
  });

  it('admits a learner whose program enrollment is keyed by student_id', async () => {
    const db = adminDb({ course_enrollments: [], program_enrollments: [{ id: 'program-row' }] });
    await expect(userHasCourseAccess(db as never, 'learner-1', course)).resolves.toBe(true);
    const programCalls = db.calls.filter((call) => call.table === 'program_enrollments');
    expect(programCalls).toContainEqual({
      table: 'program_enrollments',
      method: 'or',
      args: ['user_id.eq.learner-1,student_id.eq.learner-1'],
    });
  });

  it('denies a learner with no enrollment evidence', async () => {
    const db = adminDb({ course_enrollments: [], program_enrollments: [] });
    await expect(userHasCourseAccess(db as never, 'learner-1', course)).resolves.toBe(false);
  });

  it('does not consult program enrollments when the course has no program', async () => {
    const db = adminDb({ course_enrollments: [] });
    await expect(
      userHasCourseAccess(db as never, 'learner-1', { id: 'course-2', program_id: null }),
    ).resolves.toBe(false);
    expect(db.calls.some((call) => call.table === 'program_enrollments')).toBe(false);
  });
});
