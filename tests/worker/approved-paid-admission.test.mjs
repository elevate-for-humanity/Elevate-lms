import test from 'node:test';
import assert from 'node:assert/strict';
import { isApprovedPaidEnrollment, hasApprovedPaidLearnerEnrollment, hasAdmissionPaymentOrFunding, diagnoseEnrollmentAdmission, isCareerServicesEnrollment, hasCareerServicesEnrollment } from '../../lib/learner/approved-paid-admission.mjs';

const valid = {
  user_id:'student-1', student_id:null, status:'active', payment_status:'paid',
  approved_at:'2026-11-18T00:00:00Z', approved_by:'admin-1',
  access_granted_at:'2026-11-18T01:00:00Z', access_status:'active',
  revoked_at:null, cancelled_at:null, suspended_at:null, refunded_at:null
};

test('legacy paid enrollment requires approval and active access',()=>{
  assert.equal(isApprovedPaidEnrollment(valid),true);
  for (const field of ['approved_at','approved_by','access_granted_at']) {
    assert.equal(isApprovedPaidEnrollment({...valid,[field]:null}),false,field);
  }
  for (const field of ['revoked_at','cancelled_at','suspended_at','refunded_at']) {
    assert.equal(isApprovedPaidEnrollment({...valid,[field]:'2026-11-18T02:00:00Z'}),false,field);
  }
  for (const payment_status of [null,'pending','failed','qa_test','funded']) {
    assert.equal(isApprovedPaidEnrollment({...valid,payment_status}),false,String(payment_status));
  }
  // An active payment plan and a waived (free) course both mean payment is
  // settled or arranged, so they pass the payment prong; approval is still
  // required (see the approved_at/approved_by checks above).
  for (const payment_status of ['active','waived']) {
    assert.equal(isApprovedPaidEnrollment({...valid,payment_status}),true,String(payment_status));
  }
  for (const status of ['pending','unassigned','suspended','withdrawn','revoked']) {
    assert.equal(isApprovedPaidEnrollment({...valid,status}),false,status);
  }
  assert.equal(isApprovedPaidEnrollment({...valid,access_status:null}),false);
});

// Minimal Supabase-style chain mock: program rows come from the
// program_enrollments table, direct rows from course_enrollments.
function mockDb(programRows, directRows = [], programError = null) {
  // Chain mock that actually applies the .in(status) and .is(revoked_at, null)
  // filters PostgREST would apply, so tests exercise the query as written.
  const chain = (rows, error) => {
    const state = { statuses: null, revokedNull: false };
    const c = { select: () => c, or: () => c, eq: () => c,
      is: (_col, value) => { if (value === null) state.revokedNull = true; return c; },
      in: (_col, values) => { state.statuses = new Set(values); return c; },
      limit: async () => ({ data: rows.filter((r) =>
        (!state.statuses || state.statuses.has(r.status)) &&
        (!state.revokedNull || r.revoked_at === null)), error }) };
    return c;
  };
  return { from: (table) => table === 'course_enrollments'
    ? chain(directRows, null)
    : chain(programRows, programError) };
}

test('checks the authenticated subject on both enrollment identity columns',async()=>{
  const db=mockDb([{...valid,user_id:'other',student_id:'student-1'}]);
  assert.equal(await hasApprovedPaidLearnerEnrollment(db,'student-1'),true);
  assert.equal(await hasApprovedPaidLearnerEnrollment(db,'student-2'),false);
});

// Direct course enrollment (e.g. verified paid store fulfillment, which
// creates ONLY a course_enrollments row) admits a learner with no program
// enrollment row at all — previously the workspace layout bounced them to
// /lms/access-pending even though their course was listed.
test('direct course enrollment admits a learner with no program enrollment',async()=>{
  const direct = [{ id: 'ce-1', student_id: 'student-1', status: 'active', revoked_at: null }];
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([], direct), 'student-1'), true);
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([], [{ ...direct[0], status: 'pending' }]), 'student-1'), false);
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([], [{ ...direct[0], revoked_at: '2026-11-18T02:00:00Z' }]), 'student-1'), false);
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([], []), 'student-1'), false);
});

test('program gate still governs when a program enrollment exists',async()=>{
  const unapproved = { ...valid, approved_at: null, approved_by: null };
  const direct = [{ id: 'ce-1', student_id: 'student-1', status: 'active', revoked_at: null }];
  // Mirrored direct rows must not bypass the approved-paid check.
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([unapproved], direct), 'student-1'), false);
});

test('fails closed on read errors and does not mutate enrollment records',async()=>{
  let writes=0;
  const db={from:()=>({select:()=>({or:()=>({limit:async()=>({data:null,error:{message:'offline'}})})}),update:()=>{writes++;throw Error('must not write');}})};
  await assert.rejects(hasApprovedPaidLearnerEnrollment(db,'student-1'),/LEARNER_ENROLLMENT_ACCESS_CHECK_UNAVAILABLE/);
  assert.equal(writes,0);
});


test('verified self-pay, verified state funding, and manual approval grant access independently', () => {
  const selfPay = {
    ...valid, funding_source: 'self_pay', approved_at: null, approved_by: null,
    payment_reference: 'invoice', self_pay_application_verified_at: '2026-11-18T01:00:00Z',
  };
  assert.equal(isApprovedPaidEnrollment(selfPay), true);
  assert.equal(isApprovedPaidEnrollment({ ...selfPay, self_pay_application_verified_at: null }), false);
  assert.equal(isApprovedPaidEnrollment({ ...selfPay, payment_reference: null }), false);
  // Self-pay verification fields admit only a self_pay row; on any other
  // non-state-funded source they do not substitute for approval.
  assert.equal(isApprovedPaidEnrollment({ ...selfPay, funding_source: 'employer_sponsorship' }), false);
  assert.equal(isApprovedPaidEnrollment({ ...selfPay, refunded_at: valid.access_granted_at }), false);
  const stateFunded = { ...valid, funding_source: 'wioa', funding_verified: true, eligibility_status: 'eligible', payment_status: 'pending' };
  assert.equal(isApprovedPaidEnrollment(stateFunded), true);
  // A verified voucher / state-funded enrollment IS the approval: the
  // funder has already approved and verified the funding, so the student
  // must not also need a separate manual approval. A voucher student has
  // no payment_reference because they do not pay — the voucher is their
  // funding. (Elizabeth, Dec 1, 2026: voucher-funded HVAC students must
  // not be blocked for payment reasons.) A manual approval is NOT an
  // admission condition for state-funded rows (owner funding rule,
  // Dec 14, 2026): funding is back-office only.
  assert.equal(isApprovedPaidEnrollment({ ...stateFunded, approved_by: null }), true);
  assert.equal(isApprovedPaidEnrollment({ ...stateFunded, approved_at: null, approved_by: null }), true);
  for (const funding_source of ['wioa', 'wrg', 'workone', 'jri']) {
    const paidFunded = { ...stateFunded, funding_source, payment_status: 'paid' };
    assert.equal(hasAdmissionPaymentOrFunding(paidFunded), true);
    assert.equal(hasAdmissionPaymentOrFunding({ ...paidFunded, funding_verified: false }), false);
    // program_enrollments.eligibility_status is never populated (the
    // eligibility review writes to the applications table), so a missing
    // value does not block verified funding — only an explicitly recorded
    // non-'eligible' value does.
    assert.equal(hasAdmissionPaymentOrFunding({ ...paidFunded, eligibility_status: null }), true);
    assert.equal(hasAdmissionPaymentOrFunding({ ...paidFunded, eligibility_status: 'ineligible' }), false);
  }
  // funding_verified is likewise not an admission condition for
  // state-funded rows — an unverified WIOA row with the access prongs met
  // is admitted (Paul McIntosh's shape; see the dedicated test below).
  assert.equal(isApprovedPaidEnrollment({ ...stateFunded, funding_verified: false, payment_status: 'paid' }), true);
  assert.equal(isApprovedPaidEnrollment({ ...stateFunded, eligibility_status: 'ineligible' }), true);
});

test('verified voucher funding grants access without manual approval or payment reference', () => {
  // A voucher-funded student: WIOA ITA voucher, verified, no manual
  // approval, no payment reference, payment pending (they do not pay).
  const voucher = {
    ...valid, funding_source: 'wioa', funding_verified: true, eligibility_status: 'eligible',
    payment_status: 'pending', payment_reference: null, approved_at: null, approved_by: null,
  };
  assert.equal(hasAdmissionPaymentOrFunding(voucher), true);
  assert.equal(isApprovedPaidEnrollment(voucher), true);
  // hasAdmissionPaymentOrFunding keeps its factual verified-funding
  // semantics (staff-side tooling reads it), so unverified funding does
  // not count there. Admission itself, however, follows the Dec 14, 2026
  // funding rule: a state-funded (wioa) row is admitted on its funding
  // source alone — neither funding_verified nor eligibility_status is a
  // student gate — so both shapes below are still admitted.
  assert.equal(hasAdmissionPaymentOrFunding({ ...voucher, funding_verified: false }), false);
  assert.equal(isApprovedPaidEnrollment({ ...voucher, funding_verified: false }), true);
  assert.equal(isApprovedPaidEnrollment({ ...voucher, eligibility_status: 'ineligible' }), true);
  // A missing eligibility value does not block verified funding.
  assert.equal(isApprovedPaidEnrollment({ ...voucher, eligibility_status: null }), true);
  // A voucher recorded under the normalized 'funded' spelling (employer /
  // grant / program-funded) counts the same way when verified.
  const fundedVoucher = { ...voucher, funding_source: 'funded' };
  assert.equal(hasAdmissionPaymentOrFunding(fundedVoucher), true);
  assert.equal(isApprovedPaidEnrollment(fundedVoucher), true);
  assert.equal(isApprovedPaidEnrollment({ ...fundedVoucher, funding_verified: false }), false);
  assert.equal(isApprovedPaidEnrollment({ ...fundedVoucher, eligibility_status: 'ineligible' }), false);
  // No funding at all is still blocked: unknown source, pending payment,
  // no approval, no payment reference.
  const unfunded = {
    ...valid, funding_source: 'unknown', funding_verified: false, eligibility_status: null,
    payment_status: 'pending', payment_reference: null, approved_at: null, approved_by: null,
  };
  assert.equal(hasAdmissionPaymentOrFunding(unfunded), false);
  assert.equal(isApprovedPaidEnrollment(unfunded), false);
});

test('state funding matches recorded funding-source spellings', () => {
  for (const funding_source of ['WIOA ITA', 'WIOA_ITA', 'wioa ita', 'WIOA', 'wrg']) {
    const row = { ...valid, funding_source, funding_verified: true, eligibility_status: null, payment_status: 'pending' };
    assert.equal(hasAdmissionPaymentOrFunding(row), true, funding_source);
    assert.equal(isApprovedPaidEnrollment(row), true, funding_source);
  }
  assert.equal(hasAdmissionPaymentOrFunding({ ...valid, funding_source: 'WIOA ITA', funding_verified: false, payment_status: 'pending' }), false);
  assert.equal(hasAdmissionPaymentOrFunding({ ...valid, funding_source: 'SELF_PAY', funding_verified: true, payment_status: 'pending' }), false);
});

test('diagnoseEnrollmentAdmission names each failing gate condition', () => {
  assert.deepEqual(diagnoseEnrollmentAdmission(valid), []);
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...valid, approved_at: null, approved_by: null }), ['approval_missing']);
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...valid, access_status: 'pending', access_granted_at: null }), ['access_status_not_active', 'access_granted_at_missing']);
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...valid, status: 'pending' }), ['status_not_active']);
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...valid, suspended_at: '2026-11-18T02:00:00Z' }), ['access_revoked_cancelled_suspended_or_refunded']);
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...valid, payment_status: 'pending' }), ['payment_not_settled']);
  const wioa = { ...valid, id: 'enrollment-1', funding_source: 'wioa', funding_verified: true, eligibility_status: 'eligible', payment_status: 'pending' };
  assert.deepEqual(diagnoseEnrollmentAdmission(wioa), []);
  // State-funded rows never emit funding or approval codes (owner funding
  // rule, Dec 14, 2026) — unverified funding, a non-'eligible' eligibility
  // value, and a missing manual approval are not admission failures.
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...wioa, funding_verified: false }), []);
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...wioa, eligibility_status: 'ineligible' }), []);
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...wioa, approved_at: null, approved_by: null }), []);
  // Non-funding prongs are still diagnosed for state-funded rows.
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...wioa, access_granted_at: null }), ['access_granted_at_missing']);
  assert.deepEqual(diagnoseEnrollmentAdmission(null), ['enrollment_missing']);
});

test('diagnoseEnrollmentAdmission agrees with the gate on every row shape', () => {
  const variants = [
    valid,
    { ...valid, approved_at: null },
    { ...valid, access_granted_at: null },
    { ...valid, status: 'completed' },
    { ...valid, refunded_at: '2026-11-18T02:00:00Z' },
    { ...valid, payment_status: 'waived' },
    { ...valid, payment_status: 'pending' },
    { ...valid, funding_source: 'wioa', funding_verified: true, eligibility_status: 'eligible', payment_status: 'pending' },
    { ...valid, funding_source: 'wioa', funding_verified: false, payment_status: 'paid' },
    { ...valid, funding_source: 'self_pay', approved_at: null, approved_by: null, payment_reference: 'invoice', self_pay_application_verified_at: '2026-11-18T01:00:00Z' },
    { ...valid, funding_source: 'self_pay', approved_at: null, approved_by: null, payment_reference: null, self_pay_application_verified_at: '2026-11-18T01:00:00Z' },
  ];
  for (const row of variants) {
    assert.equal(
      diagnoseEnrollmentAdmission(row).length === 0,
      isApprovedPaidEnrollment(row),
      `diagnosis disagrees with gate for ${JSON.stringify(row)}`,
    );
  }
});

test('a gate bounce logs the specific failing conditions', async () => {
  const logged = [];
  const originalError = console.error;
  console.error = (line) => logged.push(String(line));
  try {
    // A state-funded row now bounces only on a non-funding prong: this one
    // has no access grant recorded, so the bounce is still logged — with
    // the access code, never a funding code.
    const wioa = { ...valid, id: 'enrollment-1', funding_source: 'wioa', funding_verified: false, payment_status: 'paid', access_granted_at: null };
    assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([wioa]), 'student-1'), false);
  } finally {
    console.error = originalError;
  }
  assert.equal(logged.length, 1);
  const entry = JSON.parse(logged[0]);
  assert.equal(entry.event, 'LEARNER_ADMISSION_GATE_BOUNCE');
  assert.equal(entry.userId, 'student-1');
  assert.deepEqual(entry.enrollments, [{ id: 'enrollment-1', failing: ['access_granted_at_missing'] }]);
});

// Owner funding rule (Dec 14, 2026): funding paperwork is never a
// student-dashboard requirement or access gate. For state-funded rows
// (wioa/wrg/workone/jri), neither funding_verified nor a manual approval
// may block admission; the status/access/revocation prongs still do.
test('state-funded rows are admitted on funding source alone (Paul McIntosh shape)', async () => {
  // (a) WIOA row, funding_verified absent, no approved_at/approved_by,
  // active status + access fields present -> ADMITTED.
  const paulShape = {
    user_id: 'student-1', student_id: null, status: 'active',
    funding_source: 'wioa', payment_status: 'pending',
    approved_at: null, approved_by: null,
    access_granted_at: '2026-11-18T01:00:00Z', access_status: 'active',
    revoked_at: null, cancelled_at: null, suspended_at: null, refunded_at: null,
  };
  assert.equal('funding_verified' in paulShape, false);
  assert.equal(isApprovedPaidEnrollment(paulShape), true);
  assert.deepEqual(diagnoseEnrollmentAdmission(paulShape), []);
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([paulShape]), 'student-1'), true);
  // Recorded source spellings behave the same.
  assert.equal(isApprovedPaidEnrollment({ ...paulShape, funding_source: 'WIOA ITA', funding_verified: false }), true);
  assert.equal(isApprovedPaidEnrollment({ ...paulShape, funding_source: 'WRG', funding_verified: false }), true);
  // (b) WIOA row with funding_verified true and no manual approval -> ADMITTED.
  assert.equal(isApprovedPaidEnrollment({ ...paulShape, funding_verified: true }), true);
  // The non-funding prongs still bind state-funded rows.
  assert.equal(isApprovedPaidEnrollment({ ...paulShape, status: 'pending' }), false);
  assert.equal(isApprovedPaidEnrollment({ ...paulShape, access_status: 'pending' }), false);
  assert.equal(isApprovedPaidEnrollment({ ...paulShape, access_granted_at: null }), false);
});

test('self-pay and revoked rows are unchanged by the funding rule', async () => {
  // (c) Self-pay unpaid row -> still BOUNCED (the tuition payment gate
  // Elizabeth protects is a payment gate, not funding paperwork).
  const selfPayUnpaid = {
    ...valid, funding_source: 'self_pay', payment_status: 'pending',
    approved_at: null, approved_by: null,
    payment_reference: null, self_pay_application_verified_at: null,
  };
  assert.equal(isApprovedPaidEnrollment(selfPayUnpaid), false);
  assert.deepEqual(diagnoseEnrollmentAdmission(selfPayUnpaid), ['payment_not_settled', 'approval_missing']);
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([selfPayUnpaid]), 'student-1'), false);
  // (d) Revoked/suspended state-funded rows -> still BOUNCED.
  const wioa = {
    ...valid, funding_source: 'wioa', funding_verified: false, payment_status: 'pending',
    approved_at: null, approved_by: null,
  };
  assert.equal(isApprovedPaidEnrollment(wioa), true);
  for (const field of ['revoked_at', 'cancelled_at', 'suspended_at', 'refunded_at']) {
    assert.equal(isApprovedPaidEnrollment({ ...wioa, [field]: '2026-11-18T02:00:00Z' }), false, field);
  }
  assert.deepEqual(
    diagnoseEnrollmentAdmission({ ...wioa, suspended_at: '2026-11-18T02:00:00Z' }),
    ['access_revoked_cancelled_suspended_or_refunded'],
  );
});

test('direct-course fallback stays suppressed for non-funded program failures', async () => {
  // (e) A learner WITH a program enrollment that fails on non-funding
  // grounds is not rescued by a mirrored direct course enrollment.
  const selfPayUnpaid = {
    ...valid, funding_source: 'self_pay', payment_status: 'pending',
    approved_at: null, approved_by: null,
    payment_reference: null, self_pay_application_verified_at: null,
  };
  const direct = [{ id: 'ce-1', student_id: 'student-1', status: 'active', revoked_at: null }];
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([selfPayUnpaid], direct), 'student-1'), false);
  // And a state-funded row that fails a non-funding prong is not rescued
  // either — the program gate governs whenever a program row exists.
  const wioaNoAccess = {
    ...valid, funding_source: 'wioa', funding_verified: false, payment_status: 'pending',
    approved_at: null, approved_by: null, access_granted_at: null,
  };
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([wioaNoAccess], direct), 'student-1'), false);
});

// Owner rule (Dec 22, 2026): a student who finishes their program keeps
// dashboard and career-services access. Completion changes only the
// status prong; every other prong (access granted and active, payment or
// verified funding, approval, no revocation timestamps) still applies.
test('a completed enrollment keeps the learner admitted', async () => {
  const completed = { ...valid, status: 'completed' };
  assert.equal(isApprovedPaidEnrollment(completed), true);
  assert.deepEqual(diagnoseEnrollmentAdmission(completed), []);
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([completed]), 'student-1'), true);
  // A state-funded (WIOA) completer is admitted on the funding source
  // alone, exactly like an active state-funded row.
  const wioaCompleted = {
    ...valid, status: 'completed', funding_source: 'wioa', funding_verified: true,
    payment_status: null,
  };
  assert.equal(isApprovedPaidEnrollment(wioaCompleted), true);
  assert.deepEqual(diagnoseEnrollmentAdmission(wioaCompleted), []);
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([wioaCompleted]), 'student-1'), true);
});

test('completion does not rescue a revoked, refunded, or ungranted enrollment', () => {
  const completed = { ...valid, status: 'completed' };
  for (const field of ['revoked_at', 'cancelled_at', 'suspended_at', 'refunded_at']) {
    assert.equal(isApprovedPaidEnrollment({ ...completed, [field]: '2026-11-18T02:00:00Z' }), false, field);
  }
  assert.equal(isApprovedPaidEnrollment({ ...completed, access_granted_at: null }), false);
  assert.equal(isApprovedPaidEnrollment({ ...completed, access_status: 'pending' }), false);
  assert.equal(isApprovedPaidEnrollment({ ...completed, payment_status: 'pending' }), false);
  assert.deepEqual(
    diagnoseEnrollmentAdmission({ ...completed, access_granted_at: null }),
    ['access_granted_at_missing'],
  );
});

// Owner rule (Dec 22, 2026): Career Services is not behind the admission
// gate. An active or completed enrollment that has not been revoked
// reaches Career Services on its own; the payment, funding-verification,
// approval, and access-grant prongs of the workspace gate do not apply
// there. These tests pin the career-services check itself; the layout
// applies it to the career-services routes only (career-services-routes
// .mjs), and the rest of the workspace keeps the full gate above.
test('an active student reaches Career Services even when the full gate bounces them', async () => {
  // The pre-fix bounce: a self-pay student whose payment is not settled
  // and who has no approval yet fails hasApprovedPaidLearnerEnrollment
  // and was redirected to /lms/access-pending for EVERY workspace route,
  // Career Services included. On career-services routes that bounce is
  // gone; the rest of the workspace still bounces them.
  const unpaid = {
    ...valid, funding_source: 'self_pay', payment_status: 'pending',
    approved_at: null, approved_by: null,
    payment_reference: null, self_pay_application_verified_at: null,
    access_granted_at: null, access_status: 'pending',
  };
  assert.equal(isApprovedPaidEnrollment(unpaid), false);
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([unpaid]), 'student-1'), false);
  assert.equal(isCareerServicesEnrollment(unpaid), true);
  assert.equal(await hasCareerServicesEnrollment(mockDb([unpaid]), 'student-1'), true);
  // A fully admitted active student reaches Career Services too.
  assert.equal(isCareerServicesEnrollment(valid), true);
  assert.equal(await hasCareerServicesEnrollment(mockDb([valid]), 'student-1'), true);
  // Subject scoping is unchanged: another learner's enrollment admits no one.
  assert.equal(await hasCareerServicesEnrollment(mockDb([{ ...valid, user_id: 'other', student_id: null }]), 'student-1'), false);
  assert.equal(await hasCareerServicesEnrollment(mockDb([]), 'student-1'), false);
});

test('a completed student reaches Career Services', async () => {
  const completed = { ...valid, status: 'completed' };
  assert.equal(isCareerServicesEnrollment(completed), true);
  assert.equal(await hasCareerServicesEnrollment(mockDb([completed]), 'student-1'), true);
  // Completion admits even where completion recording left every other
  // prong unset (Crystal Simms's shape the moment her finished program
  // is recorded): no access grant, no approval, no payment record.
  const bareCompleted = {
    user_id: 'student-1', student_id: null, status: 'completed',
    payment_status: null, approved_at: null, approved_by: null,
    access_granted_at: null, access_status: null,
    revoked_at: null, cancelled_at: null, suspended_at: null, refunded_at: null,
  };
  assert.equal(isApprovedPaidEnrollment(bareCompleted), false);
  assert.equal(isCareerServicesEnrollment(bareCompleted), true);
  assert.equal(await hasCareerServicesEnrollment(mockDb([bareCompleted]), 'student-1'), true);
});

test('career services still turns away withdrawn and revoked enrollments', async () => {
  for (const status of ['pending', 'unassigned', 'withdrawn', 'revoked', 'suspended']) {
    assert.equal(isCareerServicesEnrollment({ ...valid, status }), false, status);
  }
  for (const field of ['revoked_at', 'cancelled_at', 'suspended_at', 'refunded_at']) {
    assert.equal(isCareerServicesEnrollment({ ...valid, [field]: '2026-11-18T02:00:00Z' }), false, field);
    assert.equal(isCareerServicesEnrollment({ ...valid, status: 'completed', [field]: '2026-11-18T02:00:00Z' }), false, field);
  }
  assert.equal(isCareerServicesEnrollment(null), false);
  // The program gate governs career services too: a withdrawn program
  // enrollment is not rescued by a mirrored direct course enrollment.
  const withdrawn = { ...valid, status: 'withdrawn' };
  const direct = [{ id: 'ce-1', student_id: 'student-1', status: 'active', revoked_at: null }];
  assert.equal(await hasCareerServicesEnrollment(mockDb([withdrawn], direct), 'student-1'), false);
});

test('career services admits a direct-only learner and fails closed on read errors', async () => {
  const directActive = [{ id: 'ce-1', student_id: 'student-1', status: 'active', revoked_at: null }];
  assert.equal(await hasCareerServicesEnrollment(mockDb([], directActive), 'student-1'), true);
  const directCompleted = [{ id: 'ce-1', student_id: 'student-1', status: 'completed', revoked_at: null }];
  assert.equal(await hasCareerServicesEnrollment(mockDb([], directCompleted), 'student-1'), true);
  assert.equal(await hasCareerServicesEnrollment(mockDb([], [{ ...directActive[0], status: 'pending' }]), 'student-1'), false);
  const db = { from: () => ({ select: () => ({ or: () => ({ limit: async () => ({ data: null, error: { message: 'offline' } }) }) }) }) };
  await assert.rejects(hasCareerServicesEnrollment(db, 'student-1'), /LEARNER_ENROLLMENT_ACCESS_CHECK_UNAVAILABLE/);
});

// ── Completed-enrollment bookkeeping exemption (Dec 23, 2026) ──────────────
// The Austin Sparks shape: a genuine completer (certificate issued) whose
// back-office bookkeeping was never finished — payment_status null, no
// payment reference, no self-pay verification, no manual approval stamp,
// funding fields contradicting each other (SELF_PAY recorded over a
// WorkOne ITA source). Completion is terminal: the gate must admit him to
// the full workspace, while every access prong (revocation, access grant)
// keeps applying and current students keep every prong unchanged.
const austinShape = {
  user_id:'student-1', student_id:null, status:'completed',
  funding_source:'SELF_PAY', source:'workone_ita', funding_verified:false,
  payment_status:null, payment_reference:null,
  self_pay_application_verified_at:null,
  approved_at:null, approved_by:null,
  access_granted_at:'2026-09-30T00:00:00Z', access_status:'active',
  revoked_at:null, cancelled_at:null, suspended_at:null, refunded_at:null
};

test('completed enrollment with unfinished bookkeeping is admitted (Austin shape)',()=>{
  assert.equal(isApprovedPaidEnrollment(austinShape),true);
  assert.deepEqual(diagnoseEnrollmentAdmission(austinShape),[]);
});

test('completed enrollment still fails every access prong',()=>{
  for (const field of ['revoked_at','cancelled_at','suspended_at','refunded_at']) {
    assert.equal(isApprovedPaidEnrollment({...austinShape,[field]:'2026-12-01T00:00:00Z'}),false,field);
  }
  assert.equal(isApprovedPaidEnrollment({...austinShape,access_granted_at:null}),false);
  assert.equal(isApprovedPaidEnrollment({...austinShape,access_status:'revoked'}),false);
  assert.ok(diagnoseEnrollmentAdmission({...austinShape,revoked_at:'2026-12-01T00:00:00Z'})
    .includes('access_revoked_cancelled_suspended_or_refunded'));
});

test('active enrollment with the same bookkeeping gaps is still rejected',()=>{
  const activeShape = {...austinShape, status:'active'};
  assert.equal(isApprovedPaidEnrollment(activeShape),false);
  const codes = diagnoseEnrollmentAdmission(activeShape);
  assert.ok(codes.includes('payment_not_settled'));
  assert.ok(codes.includes('approval_missing'));
});

test('workspace lookup admits the Austin shape and rejects its revoked twin',async()=>{
  assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([austinShape]), 'student-1'), true);
  assert.equal(await hasApprovedPaidLearnerEnrollment(
    mockDb([{...austinShape, revoked_at:'2026-12-01T00:00:00Z'}]), 'student-1'), false);
});

test('completed enrollment with a recorded-but-unsettled payment is still rejected',()=>{
  const pending = {...austinShape, payment_status:'pending'};
  assert.equal(isApprovedPaidEnrollment(pending),false);
  assert.deepEqual(diagnoseEnrollmentAdmission(pending),['payment_not_settled']);
  // Settled payment without any approval stamp: admitted — a completer
  // cannot produce a staff stamp, and the program is finished.
  const settled = {...austinShape, payment_status:'paid'};
  assert.equal(isApprovedPaidEnrollment(settled),true);
  assert.deepEqual(diagnoseEnrollmentAdmission(settled),[]);
});

test('a settled ordinary self-pay invoice offers dashboard access without a grant or completed full application', async () => {
  const { paidProgramDashboardReady } = await import('../../lib/enrollment/paid-program-handoff.mjs');
  const invoice = {id:'invoice-1',status:'paid',customer_external_key:'user:student-1',fulfillment_type:'program_enrollment',
    fulfillment_payload:{student_id:'student-1',enrollment_id:'enrollment-1',program_id:'program-1',full_application_required:true}};
  const enrollment = {...valid,id:'enrollment-1',student_id:'student-1',program_id:'program-1',funding_source:'self_pay',
    payment_reference:'invoice-1',paused_at:null,next_required_action:'FULL_APPLICATION',
    approved_at:null,approved_by:null,self_pay_application_verified_at:'2026-12-25T18:00:00Z'};
  const evidence = {user:{id:'student-1'},invoice,enrollment,program:{id:'program-1'}};
  assert.equal(paidProgramDashboardReady(evidence),true);
  assert.equal(paidProgramDashboardReady(evidence,true),false,'partner school remains on its registration path');
  for (const row of [
    {...enrollment,paused_at:'2026-12-25T18:01:00Z'},
    {...enrollment,status:'paused'}, {...enrollment,status:'pending'}, {...enrollment,access_status:'pending'},
    {...enrollment,access_granted_at:null}, {...enrollment,self_pay_application_verified_at:null},
    {...enrollment,payment_status:'pending'}, {...enrollment,refunded_at:'2026-12-25T18:01:00Z'},
    {...enrollment,revoked_at:'2026-12-25T18:01:00Z'}, {...enrollment,suspended_at:'2026-12-25T18:01:00Z'},
    {...enrollment,payment_reference:'another-invoice'}, {...enrollment,student_id:'another-student'},
    {...enrollment,program_id:'another-program'}, {...enrollment,funding_source:'wioa'},
  ]) assert.equal(paidProgramDashboardReady({...evidence,enrollment:row}),false);
  for (const row of [
    {...invoice,status:'open'}, {...invoice,customer_external_key:'user:another-student'},
    {...invoice,fulfillment_type:'store_order'}, {...invoice,fulfillment_payload:{...invoice.fulfillment_payload,student_id:'another-student'}},
    {...invoice,fulfillment_payload:{...invoice.fulfillment_payload,enrollment_id:'another-enrollment'}},
    {...invoice,fulfillment_payload:{...invoice.fulfillment_payload,program_id:'another-program'}},
  ]) assert.equal(paidProgramDashboardReady({...evidence,invoice:row}),false);
});
