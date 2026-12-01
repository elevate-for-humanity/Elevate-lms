/** Admission authority for protected learner training surfaces. */
const ACTIVE = new Set(['active', 'enrolled', 'in_progress', 'confirmed']);
// Payment is settled or arranged: paid in full, an active payment plan, or
// a waived (free) course. A missed installment on an active plan is handled
// by the billing/suspension flow, not the access gate.
const PAID = new Set(['paid', 'paid_in_full', 'active', 'waived']);
const ACCESS = new Set(['active', 'granted']);
const norm = (value) => String(value ?? '').trim().toLowerCase();

export function isStateFunded(source) {
  // Funding sources are recorded in many spellings ('WIOA ITA',
  // 'WIOA_ITA', 'wioa', 'wrg', ...). Match the program code as a prefix of
  // the normalized value instead of requiring an exact match.
  const key = norm(source).replace(/[^a-z0-9]/g, '');
  return ['wioa', 'wrg', 'workone', 'jri'].some((code) => key === code || key.startsWith(code));
}

export function isProgramFunded(source) {
  // The normalized funding_source for an outside funder — employer, grant,
  // or program-funded (20260603000002_normalize_funding_source.sql). A
  // WIOA ITA voucher recorded under this spelling is still a voucher; it
  // only counts when the funding itself is verified (see
  // hasVerifiedProgramFunding below).
  return norm(source) === 'funded';
}

export function hasVerifiedStateFunding(row) {
  // program_enrollments.eligibility_status is never populated — the
  // eligibility review writes 'eligible' to the applications table, not
  // here — so a missing value must not block verified funding. An
  // explicitly recorded non-'eligible' value still blocks.
  const eligibility = norm(row?.eligibility_status);
  return isStateFunded(row?.funding_source) &&
    row.funding_verified === true && (!eligibility || eligibility === 'eligible');
}

export function hasVerifiedProgramFunding(row) {
  // Same verification standard as state funding: the outside funder's
  // record must be verified (funding_verified === true) and the
  // eligibility must not be explicitly non-'eligible'. An unverified
  // 'funded' row does not count — a student with no verified funding is
  // still blocked.
  const eligibility = norm(row?.eligibility_status);
  return isProgramFunded(row?.funding_source) &&
    row.funding_verified === true && (!eligibility || eligibility === 'eligible');
}

export function hasVerifiedFunding(row) {
  return hasVerifiedStateFunding(row) || hasVerifiedProgramFunding(row);
}

export function hasAdmissionPaymentOrFunding(row) {
  return isStateFunded(row?.funding_source) || isProgramFunded(row?.funding_source)
    ? hasVerifiedFunding(row)
    : PAID.has(norm(row?.payment_status));
}

export function isApprovedPaidEnrollment(row) {
  if (!row || !ACTIVE.has(norm(row.status)) || !ACCESS.has(norm(row.access_status)) ||
      !row.access_granted_at || row.revoked_at || row.cancelled_at || row.suspended_at || row.refunded_at) return false;
  const manuallyApproved = row.approved_at && row.approved_by;
  const verifiedSelfPay = norm(row.funding_source) === 'self_pay' &&
    row.self_pay_application_verified_at && row.payment_reference;
  // A verified voucher / funded enrollment IS the approval: the funder
  // (WIOA/WorkOne/WRG/JRI, or a program-funded grant/employer voucher)
  // has already approved and verified the funding, so the student must not
  // also need a separate manual approval or a self-pay payment reference.
  // A voucher student has no payment_reference because they do not pay —
  // the voucher is their funding. Students with no verified funding at all
  // still fail hasAdmissionPaymentOrFunding above, so the gate is not
  // weakened for them.
  const verifiedFunding = hasVerifiedFunding(row);
  return Boolean(hasAdmissionPaymentOrFunding(row) && (manuallyApproved || verifiedSelfPay || verifiedFunding));
}

export async function hasApprovedPaidLearnerEnrollment(db, userId) {
  if (!userId) return false;
  const { data, error } = await db.from('program_enrollments')
    .select('user_id,student_id,status,payment_status,payment_reference,funding_source,funding_verified,eligibility_status,self_pay_application_verified_at,approved_at,approved_by,access_granted_at,access_status,revoked_at,cancelled_at,suspended_at,refunded_at')
    .or(`user_id.eq.${userId},student_id.eq.${userId}`)
    .limit(200);
  if (error) throw new Error('LEARNER_ENROLLMENT_ACCESS_CHECK_UNAVAILABLE');
  const rows = data ?? [];
  if (rows.some(row =>
    (row.user_id === userId || row.student_id === userId) && isApprovedPaidEnrollment(row)
  )) return true;
  // Direct (non-program) course enrollment: a learner enrolled only through
  // a course_enrollments row — e.g. verified paid store fulfillment, which
  // creates ONLY that row — has no program_enrollments row, so the program
  // gate above can never admit them, even though the workspace lists their
  // courses (loadLearnerCourseIds counts course_enrollments). The LMS layout
  // then bounces them to /lms/access-pending and they cannot click into
  // any course. Admit them here. If the learner has ANY program_enrollments
  // row, the program gate governs: admitting on the mirrored
  // course_enrollments rows the sync trigger creates for active program
  // enrollments would bypass the approved-paid check for unpaid students.
  if (rows.length > 0) return false;
  const { data: direct, error: directError } = await db.from('course_enrollments')
    .select('id,status,revoked_at')
    .eq('student_id', userId)
    .is('revoked_at', null)
    .in('status', ['active', 'enrolled', 'in_progress', 'confirmed', 'completed'])
    .limit(1);
  if (directError) throw new Error('LEARNER_ENROLLMENT_ACCESS_CHECK_UNAVAILABLE');
  return (direct ?? []).length > 0;
}
