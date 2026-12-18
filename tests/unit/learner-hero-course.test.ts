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

  // Dec 17, 2026 — activity ranking. Kimberly's verified live shape: her
  // program enrollment in ICBP was touched Dec 17 by an administrative
  // (instructor assignment) write, while her actual coursework sits in
  // QBCU (43 lessons touched, 10 completed, last activity Dec 16). The
  // hero flipped to ICBP on the admin timestamp alone and told her to go
  // to a course she had barely opened. Activity must win over
  // enrollment-row freshness within the tier.
  it('ranks the course the learner actually worked in over a fresher administrative enrollment touch (Kimberly, Dec 17)', () => {
    const icbpProgramEnrollment: HeroEnrollmentLike = {
      ...kimberlyProgramEnrollment,
      progress: 12.35,
      activity_lessons_touched: 1,
      activity_lessons_completed: 0,
      last_activity_at: '2026-12-17T15:19:30.000Z',
      updated_at: '2026-12-17T15:44:56.000Z',
    };
    const qbcuCourseEnrollment: HeroEnrollmentLike = {
      enrollment_id: 'af7c6010-f934-4320-9382-171fcdf0a72e',
      source_table: 'course_enrollments',
      course_id: QBCU,
      course_inferred: false,
      status: 'active',
      created_at: '2026-12-07T18:46:01.000Z',
      updated_at: '2026-12-09T19:17:15.000Z',
      progress: 0,
      activity_lessons_touched: 43,
      activity_lessons_completed: 10,
      last_activity_at: '2026-12-16T21:55:30.000Z',
    };
    for (const order of permutations([icbpProgramEnrollment, qbcuCourseEnrollment])) {
      expect(selectHeroEnrollment(order)?.course_id).toBe(QBCU);
    }
  });

  // Crystal Simms's verified live shape (Dec 17, 2026): an active
  // course_enrollments row points at a DRAFT course she has never opened
  // (created Dec 15, zero activity), while her lesson activity sits in
  // QBCU (16 touched) and ICBP (2 touched). The hero must never land on
  // the zero-activity draft course.
  it('never lands on a zero-activity not-ready course when the learner has activity elsewhere (Crystal, Dec 17)', () => {
    const draftTax: HeroEnrollmentLike = {
      enrollment_id: '6e181b2d-86fd-433a-831f-fd7a92e7adbb',
      source_table: 'course_enrollments',
      course_id: '6b34ea9c-b425-4d78-9f43-2cd994907d2a',
      course_inferred: false,
      status: 'active',
      created_at: '2026-12-15T04:48:29.000Z',
      updated_at: '2026-12-15T04:48:29.000Z',
      progress: 0,
      activity_lessons_touched: 0,
      activity_lessons_completed: 0,
      last_activity_at: null,
      course_ready: false,
    };
    const icbpCourseEnrollment: HeroEnrollmentLike = {
      enrollment_id: 'ca2b7ddb-0d51-420b-8ba3-317c3e38a39c',
      source_table: 'course_enrollments',
      course_id: ICBP,
      course_inferred: false,
      status: 'active',
      created_at: '2026-11-17T16:16:29.000Z',
      updated_at: '2026-11-17T16:16:29.000Z',
      progress: 0,
      activity_lessons_touched: 2,
      activity_lessons_completed: 0,
      last_activity_at: '2026-12-17T00:53:09.000Z',
      course_ready: true,
    };
    const qbcuCourseEnrollment: HeroEnrollmentLike = {
      enrollment_id: '6252028c-48be-486c-8851-3fde7b1113d8',
      source_table: 'course_enrollments',
      course_id: QBCU,
      course_inferred: false,
      status: 'active',
      created_at: '2026-10-20T21:41:21.000Z',
      updated_at: '2026-10-20T21:41:21.000Z',
      progress: 0,
      activity_lessons_touched: 16,
      activity_lessons_completed: 0,
      last_activity_at: '2026-12-15T03:50:46.000Z',
      course_ready: true,
    };
    for (const order of permutations([draftTax, icbpCourseEnrollment, qbcuCourseEnrollment])) {
      expect(selectHeroEnrollment(order)?.course_id).toBe(QBCU);
    }
    for (const order of permutations([draftTax, icbpCourseEnrollment])) {
      expect(selectHeroEnrollment(order)?.course_id).toBe(ICBP);
    }
    // A not-ready course still surfaces when it is the only candidate —
    // ranking reorders, it does not hide the learner's sole assignment.
    expect(selectHeroEnrollment([draftTax])?.course_id).toBe(draftTax.course_id);
  });

  it('keeps tier order above activity: an inferred course with activity never displaces an enrolled course without', () => {
    const inferredWithActivity: HeroEnrollmentLike = {
      ...programInferredSibling,
      activity_lessons_touched: 20,
      activity_lessons_completed: 5,
      last_activity_at: '2026-12-16T00:00:00.000Z',
    };
    const hero = selectHeroEnrollment([inferredWithActivity, kimberlyCourseEnrollment]);
    expect(hero?.course_id).toBe(ICBP);
  });

  it('does not open the replacement when its enrollment is inactive or merely inferred', () => {
    const legacy = { ...kimberlyCourseEnrollment, course_id: QBCU };
    expect(selectHeroEnrollment([legacy, { ...kimberlyProgramEnrollment, status: 'withdrawn' }])?.course_id).toBe(QBCU);
    expect(selectHeroEnrollment([legacy, { ...kimberlyProgramEnrollment, course_inferred: true }])?.course_id).toBe(QBCU);
  });

  it('does not mutate the input array', () => {
    const rows = Object.freeze([programInferredSibling, kimberlyProgramEnrollment]);
    expect(selectHeroEnrollment(rows)?.course_id).toBe(ICBP);
    expect(rows[0]).toBe(programInferredSibling);
  });
});
