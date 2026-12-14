import { describe, expect, it } from 'vitest';
import {
  selectHeroEnrollment,
  type HeroEnrollmentLike,
} from '@/lib/learner/hero-course';

// Kimberly Pritchett's verified live shape (Dec 7, 2026): the Bookkeeping
// program (bd503ebf) holds two courses — the ICBP exam-prep course she is
// enrolled in (5a72b6d1) and the QBCU course she is not enrolled in
// (2cffc43f). Her dashboard hero repeatedly presented the QBCU course
// ("63 lessons remaining") and Continue Learning opened its first lesson,
// while My Courses correctly showed only the ICBP course.
const ICBP = '5a72b6d1-6a05-4294-832b-0a836ac4a74d';
const QBCU = '2cffc43f-b90f-4c6d-a5d1-1fd2a5e14285';

const kimberlyProgramEnrollment: HeroEnrollmentLike = {
  enrollment_id: '9053494a-ee9b-4958-885d-2d7cdff932b6',
  source_table: 'program_enrollments',
  course_id: ICBP,
  course_inferred: false,
  status: 'active',
  created_at: '2026-12-07T13:33:00.000Z',
  updated_at: '2026-12-07T13:33:00.000Z',
};
const kimberlyCourseEnrollment: HeroEnrollmentLike = {
  enrollment_id: 'course-enrollment-icbp',
  source_table: 'course_enrollments',
  course_id: ICBP,
  course_inferred: false,
  status: 'active',
  created_at: '2026-12-06T20:00:00.000Z',
  updated_at: '2026-12-06T20:00:00.000Z',
};
// The trap row: a program-inferred assignment to the sibling course. It is
// the freshest row in the list, so any "most recent wins" or "first row
// wins" pick that ignores enrollment truth lands on the wrong course.
const programInferredSibling: HeroEnrollmentLike = {
  enrollment_id: 'program-enrollment-unassigned',
  source_table: 'program_enrollments',
  course_id: QBCU,
  course_inferred: true,
  status: 'active',
  created_at: '2026-12-07T15:00:00.000Z',
  updated_at: '2026-12-07T18:00:00.000Z',
};

function permutations<T>(rows: T[]): T[][] {
  if (rows.length <= 1) return [rows];
  return rows.flatMap((row, index) =>
    permutations([...rows.slice(0, index), ...rows.slice(index + 1)]).map((rest) => [
      row,
      ...rest,
    ]),
  );
}

describe('dashboard hero course selection', () => {
  it('always resolves to the enrolled course of a multi-course program, under every input order', () => {
    const rows = [kimberlyProgramEnrollment, kimberlyCourseEnrollment, programInferredSibling];
    for (const order of permutations(rows)) {
      const hero = selectHeroEnrollment(order);
      expect(hero?.course_id).toBe(ICBP);
    }
  });

  it('never lets a program-inferred course displace an enrolled course, even when the inference is fresher', () => {
    const hero = selectHeroEnrollment([programInferredSibling, kimberlyCourseEnrollment]);
    expect(hero?.course_id).toBe(ICBP);
    expect(hero?.enrollment_id).toBe('course-enrollment-icbp');
  });

  it('returns no hero course when the learner has no enrollment (no program fallback)', () => {
    expect(selectHeroEnrollment([])).toBeNull();
  });

  it('returns no hero course when no active enrollment carries a course', () => {
    const noCourse: HeroEnrollmentLike = {
      ...kimberlyProgramEnrollment,
      enrollment_id: 'program-only',
      course_id: null,
    };
    const withdrawn: HeroEnrollmentLike = {
      ...kimberlyProgramEnrollment,
      enrollment_id: 'withdrawn',
      status: 'withdrawn',
    };
    const completed: HeroEnrollmentLike = {
      ...kimberlyCourseEnrollment,
      enrollment_id: 'completed',
      status: 'completed',
    };
    expect(selectHeroEnrollment([noCourse])).toBeNull();
    expect(selectHeroEnrollment([withdrawn])).toBeNull();
    expect(selectHeroEnrollment([completed])).toBeNull();
    expect(selectHeroEnrollment([noCourse, withdrawn, completed])).toBeNull();
  });

  it('uses a program-inferred course only when it is the sole active course assignment', () => {
    const hero = selectHeroEnrollment([programInferredSibling]);
    expect(hero?.course_id).toBe(QBCU);
  });

  it('is deterministic for multiple active enrollments: most recent activity wins under every input order', () => {
    const older: HeroEnrollmentLike = {
      enrollment_id: 'enroll-older',
      source_table: 'course_enrollments',
      course_id: 'course-older',
      course_inferred: false,
      status: 'active',
      created_at: '2026-11-01T00:00:00.000Z',
      updated_at: '2026-11-20T00:00:00.000Z',
    };
    const newer: HeroEnrollmentLike = {
      enrollment_id: 'enroll-newer',
      source_table: 'program_enrollments',
      course_id: 'course-newer',
      course_inferred: false,
      status: 'active',
      created_at: '2026-11-02T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    };
    for (const order of permutations([older, newer])) {
      expect(selectHeroEnrollment(order)?.enrollment_id).toBe('enroll-newer');
    }
  });

  it('breaks identical activity timestamps by enrollment_id, identically under every input order', () => {
    const stamp = '2026-12-01T00:00:00.000Z';
    const a: HeroEnrollmentLike = {
      enrollment_id: 'enroll-a',
      source_table: 'course_enrollments',
      course_id: 'course-a',
      course_inferred: false,
      status: 'active',
      created_at: stamp,
      updated_at: stamp,
    };
    const b: HeroEnrollmentLike = { ...a, enrollment_id: 'enroll-b', course_id: 'course-b' };
    for (const order of permutations([a, b])) {
      expect(selectHeroEnrollment(order)?.enrollment_id).toBe('enroll-a');
    }
  });

  it('keeps partner-delivered enrollments first, as the previous hero did', () => {
    const partner: HeroEnrollmentLike = {
      enrollment_id: 'partner-1',
      source_table: 'partner_lms_enrollments',
      course_id: 'partner-course',
      course_inferred: false,
      status: 'active',
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    };
    for (const order of permutations([partner, kimberlyProgramEnrollment])) {
      expect(selectHeroEnrollment(order)?.enrollment_id).toBe('partner-1');
    }
  });

  it('ranks a holder secondary assignment below the primary enrolled course', () => {
    const secondary: HeroEnrollmentLike = {
      enrollment_id: 'secondary-1',
      source_table: 'course_enrollments',
      course_id: QBCU,
      course_inferred: false,
      assignment_kind: 'secondary',
      status: 'active',
      created_at: '2026-12-07T16:00:00.000Z',
      updated_at: '2026-12-07T18:30:00.000Z',
    };
    for (const order of permutations([secondary, kimberlyProgramEnrollment])) {
      expect(selectHeroEnrollment(order)?.course_id).toBe(ICBP);
    }
  });

  it('does not mutate the input array', () => {
    const rows = Object.freeze([programInferredSibling, kimberlyProgramEnrollment]);
    expect(selectHeroEnrollment(rows)?.course_id).toBe(ICBP);
    expect(rows[0]).toBe(programInferredSibling);
  });
  it('keeps Continue Learning on the enrolled Intuit replacement when the legacy enrollment is fresher', () => {
    const legacy = { ...kimberlyCourseEnrollment, enrollment_id: 'legacy', course_id: QBCU,
      updated_at: '2026-12-14T15:00:00Z' };
    const replacement = { ...kimberlyCourseEnrollment, enrollment_id: 'replacement' };
    for (const order of permutations([legacy, replacement])) {
      expect(selectHeroEnrollment(order)?.course_id).toBe(ICBP);
    }
  });
  it('does not open the replacement when its enrollment is inactive or merely inferred', () => {
    const legacy = { ...kimberlyCourseEnrollment, course_id: QBCU };
    expect(selectHeroEnrollment([legacy, { ...kimberlyProgramEnrollment, status: 'withdrawn' }])?.course_id).toBe(QBCU);
    expect(selectHeroEnrollment([legacy, { ...kimberlyProgramEnrollment, course_inferred: true }])?.course_id).toBe(QBCU);
  });

});
