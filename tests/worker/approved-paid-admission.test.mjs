import test from 'node:test';
import assert from 'node:assert/strict';
import { isApprovedPaidEnrollment, hasApprovedPaidLearnerEnrollment, hasAdmissionPaymentOrFunding, diagnoseEnrollmentAdmission } from '../../lib/learner/approved-paid-admission.mjs';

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
  assert.equal(isApprovedPaidEnrollment({ ...selfPay, funding_source: 'wioa' }), false);
  assert.equal(isApprovedPaidEnrollment({ ...selfPay, refunded_at: valid.access_granted_at }), false);
  const stateFunded = { ...valid, funding_source: 'wioa', funding_verified: true, eligibility_status: 'eligible', payment_status: 'pending' };
  assert.equal(isApprovedPaidEnrollment(stateFunded), true);
  // A verified voucher / state-funded enrollment IS the approval: the
  // funder has already approved and verified the funding, so the student
  // must not also need a separate manual approval. A voucher student has
  // no payment_reference because they do not pay — the voucher is their
  // funding. (Elizabeth, Dec 1, 2026: voucher-funded HVAC students must
  // not be blocked for payment reasons.)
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
  assert.equal(isApprovedPaidEnrollment({ ...stateFunded, funding_verified: false, payment_status: 'paid' }), false);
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
  // Unverified voucher funding does not count.
  assert.equal(isApprovedPaidEnrollment({ ...voucher, funding_verified: false }), false);
  assert.equal(hasAdmissionPaymentOrFunding({ ...voucher, funding_verified: false }), false);
  // Explicitly ineligible funding still blocks, even when verified.
  assert.equal(isApprovedPaidEnrollment({ ...voucher, eligibility_status: 'ineligible' }), false);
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
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...wioa, funding_verified: false }), ['funding_not_verified']);
  assert.deepEqual(diagnoseEnrollmentAdmission({ ...wioa, eligibility_status: 'ineligible' }), ['funding_eligibility_not_eligible']);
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
    const wioa = { ...valid, id: 'enrollment-1', funding_source: 'wioa', funding_verified: false, payment_status: 'paid' };
    assert.equal(await hasApprovedPaidLearnerEnrollment(mockDb([wioa]), 'student-1'), false);
  } finally {
    console.error = originalError;
  }
  assert.equal(logged.length, 1);
  const entry = JSON.parse(logged[0]);
  assert.equal(entry.event, 'LEARNER_ADMISSION_GATE_BOUNCE');
  assert.equal(entry.userId, 'student-1');
  assert.deepEqual(entry.enrollments, [{ id: 'enrollment-1', failing: ['funding_not_verified'] }]);
});
