/**
 * Replaced-course path (Dec 14, 2026): a learner enrolled in a course that
 * another course replaced (metadata.replacesCourseId) must be shown the way
 * into the replacement course — that is where her workbook and activities
 * live. The resolver is data-driven and fails safe: no replacement row, a
 * self-reference, or a lookup error all yield no banner and an unchanged
 * page.
 */
import { describe, expect, it } from 'vitest';
import {
  loadCourseReplacement,
  pickCourseReplacement,
} from '@/lib/lms/course-replacement';

const OLD = '2cffc43f-b90f-4c6d-a5d1-1fd2a5e14285';
const NEW = '5a72b6d1-6a05-4294-832b-0a836ac4a74d';

describe('pickCourseReplacement', () => {
  it('returns the replacement course recorded against the old course', () => {
    expect(
      pickCourseReplacement(
        [{ id: NEW, title: 'Intuit Certified Bookkeeping Professional — Elevate Exam Preparation' }],
        OLD,
      ),
    ).toEqual({
      id: NEW,
      title: 'Intuit Certified Bookkeeping Professional — Elevate Exam Preparation',
    });
  });

  it('returns null when no course replaces this one', () => {
    expect(pickCourseReplacement([], OLD)).toBeNull();
    expect(pickCourseReplacement(null, OLD)).toBeNull();
    expect(pickCourseReplacement(undefined, OLD)).toBeNull();
  });

  it('never points a course at itself', () => {
    expect(pickCourseReplacement([{ id: OLD, title: 'Same course' }], OLD)).toBeNull();
  });
});

function fakeDb(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'contains']) chain[method] = () => chain;
  chain.limit = async () => result;
  return { from: () => chain } as never;
}

describe('loadCourseReplacement', () => {
  it('resolves the replacement through the courses lookup', async () => {
    const db = fakeDb({ data: [{ id: NEW, title: 'New course' }], error: null });
    await expect(loadCourseReplacement(db, OLD)).resolves.toEqual({
      id: NEW,
      title: 'New course',
    });
  });

  it('fails safe to null on a lookup error', async () => {
    const db = fakeDb({ data: null, error: { message: 'boom' } });
    await expect(loadCourseReplacement(db, OLD)).resolves.toBeNull();
  });

  it('fails safe to null when the lookup throws', async () => {
    const db = {
      from: () => {
        throw new Error('offline');
      },
    } as never;
    await expect(loadCourseReplacement(db, OLD)).resolves.toBeNull();
  });
});
