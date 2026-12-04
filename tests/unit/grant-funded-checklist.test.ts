import { describe, expect, it } from 'vitest';
import { JOB_READY_MODULES } from '@/lib/career/job-ready';
import {
  countCompletedGrantModules,
  grantExamUploadStatus,
  isConfirmedGrantEnrollment,
} from '@/lib/learner/grant-funded-checklist';

const funded = {
  funding_source: 'WIOA ITA', funding_status: 'funded', funding_verified: true,
  status: 'active', enrollment_state: 'active',
};

describe('grant-funded learner checklist', () => {
  it('recognizes explicit confirmed WIOA and Workforce Ready Grant sources', () => {
    for (const source of ['  WIOA ', 'WIOA ITA', 'wioa_ita', 'WRG', 'Workforce-Ready Grant']) {
      expect(isConfirmedGrantEnrollment({ ...funded, funding_source: source })).toBe(true);
    }
    expect(isConfirmedGrantEnrollment({ ...funded, status: 'completed', enrollment_state: 'completed' })).toBe(true);
  });

  it('does not treat payment, source guesses, or pending/blocked enrollments as grants', () => {
    for (const change of [
      { funding_source: 'self_pay' }, { funding_source: 'employer' }, { funding_source: null },
      { funding_verified: false }, { funding_status: 'pending' }, { status: 'applied' },
      { enrollment_state: 'pending_funding_verification' }, { enrollment_state: 'suspended' },
      { revoked_at: '2026-12-01' }, { suspended_at: '2026-12-01' },
      { cancelled_at: '2026-12-01' }, { refunded_at: '2026-12-01' },
    ]) expect(isConfirmedGrantEnrollment({ ...funded, ...change })).toBe(false);
  });

  it('counts only distinct completed or passed canonical SCORM modules', () => {
    const ids = JOB_READY_MODULES.map((module) => module.id);
    const [first, second, third] = JOB_READY_MODULES;
    expect(countCompletedGrantModules(ids, [
      { scorm_package_id: first.id, status: 'completed' },
      { scorm_package_id: first.id, status: 'passed' },
      { scorm_package_id: second.id, status: 'passed' },
      { scorm_package_id: third.id, status: 'failed' },
      { scorm_package_id: 'not-a-job-ready-module', status: 'completed' },
    ])).toBe(2);
    expect(countCompletedGrantModules(ids, ids.map((id) =>
      ({ scorm_package_id: id, status: 'completed' })))).toBe(7);
  });

  it('only accepts earned exam evidence for the matching program, not prerequisites', () => {
    const exam = { program_id: 'hvac', upload_type: 'exam_result', verification_status: 'pending' };
    expect(grantExamUploadStatus('hvac', [
      { ...exam, upload_type: 'prerequisite', verification_status: 'approved' },
      { ...exam, program_id: 'other', verification_status: 'approved' },
    ])).toBe('not_submitted');
    expect(grantExamUploadStatus('hvac', [{ ...exam, verification_status: 'rejected' }])).toBe('rejected');
    expect(grantExamUploadStatus('hvac', [exam])).toBe('pending');
    expect(grantExamUploadStatus('hvac', [exam, { ...exam, verification_status: 'approved' }])).toBe('approved');
  });
});
