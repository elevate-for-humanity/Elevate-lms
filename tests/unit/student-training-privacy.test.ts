import { describe, expect, it } from 'vitest';
import { completionAlert, holderCredentialStatus, holderTrainingEvidenceStatus, holderTrainingRecord } from '@/lib/program-holder/student-training';
import { submittedTrainingHours, verifiedTrainingForEnrollment } from '@/lib/program-holder/verified-hours';

describe('holder training disclosure', () => {
  it('never returns confidential financial fields, including future columns', () => {
    const record = holderTrainingRecord({ id: 'enrollment', full_name: 'Student', expected_end_date: '2026-11-01',
      voucher_id: 'secret', amount_paid_cents: 500000, funding_verified: true, payment_status: 'paid',
      expected_payout_cents: 10000, new_financial_column: 'private' });
    expect(record).toEqual({ id: 'enrollment', full_name: 'Student', expected_end_date: '2026-11-01' });
  });
  it.each([
    ['2026-11-19', 'Completion due within 30 days'],
    ['2026-11-03', 'Completion due within 14 days'],
    ['2026-10-27', 'Completion due within 7 days'],
    ['2026-10-20', 'Completion due today'],
    ['2026-10-19', 'Completion overdue — confirm progress'],
  ])('reports planned completion %s without certifying the student', (expected_end_date, alert) => {
    const row = { expected_end_date, status: 'active' };
    expect(completionAlert(row, '2026-10-20')).toBe(alert);
    expect(row.status).toBe('active');
  });
  it('requires a documented actual date even for a completed enrollment', () => {
    expect(completionAlert({ status: 'completed', expected_end_date: '2026-10-01' }, '2026-10-20')).toContain('documentation');
    expect(completionAlert({ status: 'completed', completion_date: '2026-10-01' }, '2026-10-20')).toBeNull();
  });
  it('does not guess a missing expected date', () => expect(completionAlert({}, '2026-10-20')).toContain('missing'));
  it.each([
    [{ status: 'unassigned', enrollment_state: 'applied' }],
    [{ status: 'checkout_pending', enrollment_state: 'payment_required' }],
    [{ status: 'payment_required', enrollment_state: 'payment_required' }],
    [{ status: 'pending_payment', enrollment_state: 'applied' }],
    [{ status: 'inactive', enrollment_state: 'withdrawn' }],
    [{ status: 'withdrawn', enrollment_state: 'withdrawn' }],
  ])('stays silent for a student not in training: %o', (row) => {
    expect(completionAlert(row, '2026-10-20')).toBeNull();
  });
  it('still flags an in-training student whose expected date is missing', () => {
    expect(completionAlert({ status: 'active', enrollment_state: 'active' }, '2026-10-20')).toContain('missing');
  });
});

it('does not promote uploaded evidence or expose its earned date before approval', () => {
  expect(holderCredentialStatus({ user_id: 'student', program_id: 'hvac' }, [
    { user_id: 'student', program_id: 'hvac', verification_status: 'pending', credential_earned_date: '2026-10-01' },
    { user_id: 'another-student', program_id: 'hvac', verification_status: 'approved', credential_earned_date: '2026-10-02' },
  ])).toEqual({ certification_status: 'Submitted for review', credential_earned_date: null, certificate_verified_at: null });
});
it('returns only approved dates for the same student and program', () => {
  expect(holderCredentialStatus({ user_id: 'student', program_id: 'hvac' }, [
    { user_id: 'student', program_id: 'other', verification_status: 'approved', credential_earned_date: '2026-10-01' },
    { user_id: 'student', program_id: 'hvac', upload_type: 'exam_result', verification_status: 'approved', verified_by: 'staff', credential_earned_date: '2026-10-02', verified_at: '2026-10-20T12:00:00Z' },
  ])).toEqual({ certification_status: 'Approved evidence', credential_earned_date: '2026-10-02', certificate_verified_at: '2026-10-20T12:00:00Z' });
});

it('keeps enrollment-linked training evidence separate from a verified credential', () => {
  const row = { id: 'referral', enrollment_id: 'enrollment', roster_source: 'holder_student',
    student_id: 'student', program_id: 'hvac' };
  const documents = [
    { document_type: 'lab_tracker', description: '{"enrollment_id":"enrollment"}', status: 'approved', reviewed_at: '2026-10-31' },
    { document_type: 'lab_tracker', description: '{"enrollment_id":"unrelated"}', status: 'approved' },
  ];
  expect(holderTrainingEvidenceStatus(row, documents)).toBe('Approved evidence');
  expect(holderTrainingEvidenceStatus({ ...row, enrollment_id: null }, documents)).toBeNull();
  expect(holderCredentialStatus(row, [])).toEqual({
    certification_status: 'Upload missing', credential_earned_date: null, certificate_verified_at: null,
  });
  expect(holderCredentialStatus(row, [{ user_id: 'student', program_id: 'hvac',
    upload_type: 'exam_result', verification_status: 'approved', verified_by: 'staff', credential_earned_date: '2026-10-02', verified_at: '2026-10-20' }]))
    .toEqual({ certification_status: 'Approved evidence', credential_earned_date: '2026-10-02',
      certificate_verified_at: '2026-10-20' });
});

it('counts submitted and verified hours separately without counting linked clocks twice', () => {
  const row = { student_id: 'student', program_id: 'program', program_slug: 'hvac' };
  const hours = [
    { id: 'ledger', user_id: 'student', program_slug: 'hvac', approval_status: 'pending', hours_claimed: '2.5' },
    { id: 'verified', user_id: 'student', program_slug: 'hvac', approval_status: 'approved', accepted_hours: 3 },
    { id: 'linked', user_id: 'student', program_slug: null, progress_entry_id: 'old', status: 'pending', hours: 1 },
    { id: 'unscoped', user_id: 'student', program_slug: null, status: 'pending', hours: 100 },
  ];
  const progress = [
    { id: 'mirror', apprentice_id: 'student', program_id: 'program', hour_entry_id: 'ledger', status: 'submitted', hours_worked: 2.5 },
    { id: 'old', apprentice_id: 'student', program_id: 'program', status: 'submitted', hours_worked: 1 },
    { id: 'direct', apprentice_id: 'student', program_id: 'program', status: 'submitted', hours_worked: 4 },
    { id: 'verified-mirror', apprentice_id: 'student', program_id: 'program', hour_entry_id: 'verified', status: 'verified', hours_worked: 9 },
    { id: 'different', apprentice_id: 'student', program_id: 'another', status: 'submitted', hours_worked: 15 },
  ];
  expect(submittedTrainingHours(row, [...hours, hours[0]], [...progress, progress[2]])).toBe(7.5);
  expect(verifiedTrainingForEnrollment(row, hours, progress).total).toBe(3);
  expect(submittedTrainingHours({ ...row, user_id: 'conflicting' }, hours, progress)).toBe(0);
});

it('distinguishes an automatically accepted file from verified exam evidence', () => {
  expect(holderCredentialStatus({ user_id: 'student', program_id: 'hvac' }, [{
    user_id: 'student', program_id: 'hvac', upload_type: 'exam_result',
    verification_status: 'approved', verified_at: '2026-12-09',
  }])).toEqual({
    certification_status: 'Upload received',
    credential_earned_date: null,
    certificate_verified_at: null,
  });
});
