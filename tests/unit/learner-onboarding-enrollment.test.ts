import assert from 'node:assert/strict';
import { test } from 'vitest';
import { selectOnboardingEnrollment } from '@/lib/learner/onboarding-enrollment';

const program = { enrollment_id: 'program-owner', source_table: 'program_enrollments', status: 'active' };
test('newer external assignments do not replace the program owning document requirements', () => {
  const partner = { enrollment_id: 'provider-course', source_table: 'partner_lms_enrollments', status: 'active' };
  const course = { enrollment_id: 'direct-course', source_table: 'course_enrollments', status: 'active' };
  assert.equal(selectOnboardingEnrollment([partner, course, program]), program);
});
test('active program takes precedence over a completed program', () => {
  const completed = { ...program, enrollment_id: 'old-program', status: 'completed' };
  assert.equal(selectOnboardingEnrollment([completed, program]), program);
});
test('retains a completed program when no active program exists', () => {
  const completed = { ...program, status: 'completed' };
  assert.equal(selectOnboardingEnrollment([completed]), completed);
});
test('does not use foreign enrollment IDs when no program is assigned', () => {
  assert.equal(selectOnboardingEnrollment([{ source_table: 'course_enrollments', status: 'active' }]), null);
  assert.equal(selectOnboardingEnrollment([]), null);
});
test('picks the most recently active program enrollment deterministically, in either input order', () => {
  const older = {
    ...program,
    enrollment_id: 'program-older',
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-20T00:00:00.000Z',
  };
  const newer = {
    ...program,
    enrollment_id: 'program-newer',
    created_at: '2026-11-02T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };
  assert.equal(selectOnboardingEnrollment([older, newer]), newer);
  assert.equal(selectOnboardingEnrollment([newer, older]), newer);
});
