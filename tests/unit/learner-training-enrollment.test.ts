import { describe, expect, it } from 'vitest';
import { selectTrainingEnrollment } from '@/lib/learner/training-enrollment';

const registration = { source_table: 'program_enrollments' as const, course_id: null, status: 'active' };
const internal = { source_table: 'course_enrollments' as const, course_id: 'internal-course', status: 'active' };
const partner = { source_table: 'partner_lms_enrollments' as const, course_id: 'partner-course', status: 'in_progress' };

describe('learner instructional assignment', () => {
  it('does not mark a program-only or unassigned partner registration complete', () => {
    expect(selectTrainingEnrollment([registration, { ...partner, course_id: null }])).toBeNull();
  });
  it('finds an assigned internal course behind a more recent program-only registration', () => {
    expect(selectTrainingEnrollment([registration, internal])).toBe(internal);
  });
  it('retains the assigned partner course preference without reordering enrollments', () => {
    const enrollments = Object.freeze([internal, partner]);
    expect(selectTrainingEnrollment(enrollments)).toBe(partner);
    expect(enrollments[0]).toBe(internal);
  });
  it('does not use pending, cancelled or withdrawn course records as active assignments', () => {
    for (const status of ['pending', 'cancelled', 'withdrawn']) {
      expect(selectTrainingEnrollment([{ ...internal, status }])).toBeNull();
    }
  });
  it('keeps completed course assignments and prefers a current active assignment', () => {
    const completed = { ...partner, status: 'completed' };
    expect(selectTrainingEnrollment([completed])).toBe(completed);
    expect(selectTrainingEnrollment([completed, internal])).toBe(internal);
  });
  it('picks the most recently active enrolled course deterministically, in either input order', () => {
    const older = {
      ...internal,
      enrollment_id: 'enroll-older',
      course_id: 'course-older',
      created_at: '2026-11-01T00:00:00.000Z',
      updated_at: '2026-11-20T00:00:00.000Z',
    };
    const newer = {
      ...internal,
      enrollment_id: 'enroll-newer',
      course_id: 'course-newer',
      created_at: '2026-11-02T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    };
    expect(selectTrainingEnrollment([older, newer])).toBe(newer);
    expect(selectTrainingEnrollment([newer, older])).toBe(newer);
  });
  it('never lets a program-inferred course outrank an enrolled course', () => {
    const inferred = {
      ...internal,
      enrollment_id: 'enroll-inferred',
      course_id: 'course-inferred',
      course_inferred: true,
      created_at: '2026-12-07T15:00:00.000Z',
      updated_at: '2026-12-07T18:00:00.000Z',
    };
    const enrolled = {
      ...internal,
      enrollment_id: 'enroll-real',
      course_id: 'course-real',
      course_inferred: false,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    };
    expect(selectTrainingEnrollment([inferred, enrolled])).toBe(enrolled);
    expect(selectTrainingEnrollment([enrolled, inferred])).toBe(enrolled);
  });
});
