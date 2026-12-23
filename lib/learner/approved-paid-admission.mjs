/** Admission authority for protected learner training surfaces. */
const ACTIVE = new Set(['active', 'enrolled', 'in_progress', 'confirmed']);
// Payment is settled or arranged: paid in full, an active payment plan, or
// a waived (free) course. A missed installment on an active plan is handled
// by the billing/suspension flow, not the access gate.
const PAID = new Set(['paid', 'paid_in_full', 'active', 'waived']);
const ACCESS = new Set(['active', 'granted']);
const DIRECT_ACTIVE = new Set([...ACTIVE, 'completed']);
// Owner rule (Dec 22, 2026): finishing a program is not a revocation. A
// 'completed' enrollment keeps the learner admitted to the workspace —
// dashboard, career services, resume builder, job feed, and their
// credential/test records — exactly as the direct course_enrollments
// fallback below already treats 'completed' (DIRECT_ACTIVE) and as the
// course-access boundary's status filters already expect. Every other
// prong still applies in full: access must be granted and active, the
// payment/funding and approval prongs are unchanged, and a completed row
// that was also revoked, cancelled, suspended, or refunded does not pass.
const ADMITTED = new Set([...ACTIVE, 'completed']);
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
  if (!row || !ADMITTED.has(norm(row.status)) || !ACCESS.has(norm(row.access_status)) ||
      !row.access_granted_at || row.revoked_at || row.cancelled_at || row.suspended_at || row.refunded_at) return false;
  // State-funded (voucher) rows: funding is a back-office matter between
  // Elevate and the funder, never a student-dashboard requirement or
  // access gate (owner rule, Dec 14, 2026). A state-funded row passes the
  // payment/funding and approval prongs on the strength of its funding
  // source alone — neither funding_verified nor a manual
  // approved_at/approved_by may block it. The status, access-status,
  // access-granted, and revocation prongs above still apply in full.
  // hasVerifiedStateFunding / hasAdmissionPaymentOrFunding keep their
  // factual semantics for the staff-side funding tooling that reads them;
  // they no longer decide admission for these rows.
  if (isStateFunded(row?.funding_source)) return true;
  // Completed enrollments (owner rule, Dec 23, 2026 — the Austin Sparks
  // case): completion is a terminal state the platform itself recorded.
  // A completer whose payment bookkeeping was never recorded at all —
  // payment_status NULL, no payment reference, no manual approval stamp,
  // funding fields contradicting each other (a WorkOne ITA source
  // recorded as SELF_PAY) — has unfinished back-office bookkeeping, not
  // an unsettled bill, and must not be bounced from the workspace they
  // already earned their way through. For completers the payment prong
  // is therefore absent-or-settled and the approval prong does not
  // apply: a completer cannot produce a staff approval stamp. A
  // completed row with a payment_status that is recorded but unsettled
  // (pending / failed / qa_test) still fails below, exactly as pinned
  // when 'completed' joined ADMITTED; a revoked, cancelled, suspended,
  // or refunded completer, or one whose access was never granted,
  // already failed the access prongs above. Current students (active /
  // enrolled / in_progress / confirmed) keep every prong unchanged.
  if (norm(row.status) === 'completed') {
    return !norm(row.payment_status) || PAID.has(norm(row.payment_status));
  }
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

/**
 * The specific gate conditions a program_enrollments row fails, as
 * stable machine-readable codes. Returns [] exactly when
 * isApprovedPaidEnrollment(row) is true. Used to log admission-gate
 * bounces server-side so each one is diagnosable (which field, on which
 * enrollment) instead of a silent redirect to /lms/access-pending.
 */
export function diagnoseEnrollmentAdmission(row) {
  if (!row) return ['enrollment_missing'];
  const failing = [];
  if (!ADMITTED.has(norm(row.status))) failing.push('status_not_active');
  if (!ACCESS.has(norm(row.access_status))) failing.push('access_status_not_active');
  if (!row.access_granted_at) failing.push('access_granted_at_missing');
  if (row.revoked_at || row.cancelled_at || row.suspended_at || row.refunded_at) {
    failing.push('access_revoked_cancelled_suspended_or_refunded');
  }
  if (!isStateFunded(row.funding_source)) {
    if (norm(row.status) === 'completed') {
      // Completers mirror isApprovedPaidEnrollment: the only payment
      // finding is a recorded-but-unsettled payment_status; absent
      // bookkeeping is not a finding, and approval stamps are never an
      // admission condition on a finished program.
      if (norm(row.payment_status) && !PAID.has(norm(row.payment_status))) {
        failing.push('payment_not_settled');
      }
    } else {
      // Payment prong mirrors isApprovedPaidEnrollment for non-state
      // rows: PAID for ordinary rows, verified funding for 'funded' rows
      // (via hasAdmissionPaymentOrFunding).
      if (!hasAdmissionPaymentOrFunding(row)) {
        failing.push('payment_not_settled');
      }
      const manuallyApproved = Boolean(row.approved_at && row.approved_by);
      const verifiedSelfPay = norm(row.funding_source) === 'self_pay' &&
        Boolean(row.self_pay_application_verified_at && row.payment_reference);
      // A verified 'funded' (program-funded/voucher) row is its own
      // approval, exactly as in isApprovedPaidEnrollment.
      if (!manuallyApproved && !verifiedSelfPay && !hasVerifiedFunding(row)) failing.push('approval_missing');
    }
  }
  // State-funded rows emit no funding or approval codes: neither
  // funding_verified, eligibility_status, nor a manual approval is an
  // admission condition for them (see isApprovedPaidEnrollment).
  return failing;
}

// These are read-only operations. Retry only explicit transient gateway
// failures and status-zero transport failures without a database error code,
// once; never retry authorization/schema errors or treat a failed
// or malformed program lookup as permission to use the course-only fallback.
const TRANSIENT_ADMISSION_STATUS = new Set([502, 503, 504]);
const ADMISSION_ERROR_CODES = new Set([
  'PGRST000', 'PGRST001', 'PGRST002', 'PGRST003', 'PGRST204', 'PGRST205',
  '42501', '42703', '42P01', '57014',
]);
function admissionReadUnavailable(relation, response, kind) {
  const status = response?.status;
  const code = response?.error?.code;
  try {
    console.error(JSON.stringify({
      event: 'LEARNER_ENROLLMENT_ACCESS_CHECK_UNAVAILABLE',
      relation, kind,
      status: Number.isInteger(status) && status >= 0 && status <= 599 ? status : null,
      code: ADMISSION_ERROR_CODES.has(code) ? code : null,
    }));
  } catch { /* diagnostics must not change the authorization result */ }
  throw new Error('LEARNER_ENROLLMENT_ACCESS_CHECK_UNAVAILABLE');
}

async function readAdmissionRows(relation, request) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await request();
    } catch {
      admissionReadUnavailable(relation, null, 'request_exception');
    }
    if (response?.error) {
      const transportFailure = response.status === 0 &&
        (response.error.code == null || response.error.code === '');
      if (attempt === 0 && (TRANSIENT_ADMISSION_STATUS.has(response.status) || transportFailure)) {
        await new Promise(resolve => setTimeout(resolve, 100));
        continue;
      }
      admissionReadUnavailable(relation, response, 'database_error');
    }
    if (!Array.isArray(response?.data) || response.data.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
      admissionReadUnavailable(relation, response, 'invalid_response');
    }
    return response.data;
  }
  return admissionReadUnavailable(relation, null, 'retry_exhausted');
}

export async function hasApprovedPaidLearnerEnrollment(db, userId) {
  if (!userId) return false;
  const rows = await readAdmissionRows('program_enrollments', () => db.from('program_enrollments')
    .select('id,user_id,student_id,status,payment_status,payment_reference,funding_source,funding_verified,eligibility_status,self_pay_application_verified_at,approved_at,approved_by,access_granted_at,access_status,revoked_at,cancelled_at,suspended_at,refunded_at')
    .or(`user_id.eq.${userId},student_id.eq.${userId}`)
    .limit(200));
  if (rows.some(row =>
    (row.user_id === userId || row.student_id === userId) && isApprovedPaidEnrollment(row)
  )) return true;
  if (rows.length > 0) {
    // The learner has program enrollments but none passes the gate, and
    // the program gate governs (no course-only fallback below). Log the
    // specific failing condition per enrollment so the bounce to
    // /lms/access-pending is diagnosable from server logs instead of
    // silent. Diagnostics must never break the gate itself.
    try {
      console.error(JSON.stringify({
        event: 'LEARNER_ADMISSION_GATE_BOUNCE',
        userId,
        enrollments: rows
          .filter(row => row.user_id === userId || row.student_id === userId)
          .map(row => ({ id: row.id ?? null, failing: diagnoseEnrollmentAdmission(row) })),
      }));
    } catch { /* diagnostics only */ }
  }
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
  const direct = await readAdmissionRows('course_enrollments', () => db.from('course_enrollments')
    .select('id,student_id,status,revoked_at')
    .eq('student_id', userId)
    .is('revoked_at', null)
    .in('status', [...DIRECT_ACTIVE])
    .limit(1));
  // The query is subject-scoped, but an incomplete or mismatched returned
  // projection is not proof of admission. Validate the same contract here.
  return direct.some(row => row.student_id === userId && DIRECT_ACTIVE.has(norm(row.status)) && row.revoked_at === null);
}

// Owner rule (Dec 22, 2026): Career Services is not behind the admission
// gate. A signed-in learner whose enrollment is active — or completed:
// finishing a program is not a revocation — reaches Career Services (the
// career home, resume builder, placement/job feed, and the
// credential-to-resume flow) on the strength of that enrollment alone.
// The payment, funding-verification, manual-approval, and access-grant
// prongs of isApprovedPaidEnrollment do NOT apply on career-services
// routes: career help must not wait on back-office paperwork. The status
// prong and the revocation prong still apply in full — a withdrawn,
// revoked, cancelled, suspended, or refunded enrollment admits nobody —
// and authentication plus per-student data isolation are untouched: the
// caller still requires a signed-in user and every read here stays
// subject-scoped to that user.
export function isCareerServicesEnrollment(row) {
  if (!row || !ADMITTED.has(norm(row.status))) return false;
  return !(row.revoked_at || row.cancelled_at || row.suspended_at || row.refunded_at);
}

export async function hasCareerServicesEnrollment(db, userId) {
  if (!userId) return false;
  const rows = await readAdmissionRows('program_enrollments', () => db.from('program_enrollments')
    .select('id,user_id,student_id,status,revoked_at,cancelled_at,suspended_at,refunded_at')
    .or(`user_id.eq.${userId},student_id.eq.${userId}`)
    .limit(200));
  if (rows.some(row =>
    (row.user_id === userId || row.student_id === userId) && isCareerServicesEnrollment(row)
  )) return true;
  // Same governance as the admission gate: when program rows exist they
  // decide, so a mirrored direct row cannot rescue a withdrawn or revoked
  // program enrollment. The direct course_enrollments fallback serves
  // only learners with no program enrollment at all (e.g. verified paid
  // store fulfillment), whose active/completed direct rows count here
  // exactly as they do for the workspace gate.
  if (rows.length > 0) return false;
  const direct = await readAdmissionRows('course_enrollments', () => db.from('course_enrollments')
    .select('id,student_id,status,revoked_at')
    .eq('student_id', userId)
    .is('revoked_at', null)
    .in('status', [...DIRECT_ACTIVE])
    .limit(1));
  return direct.some(row => row.student_id === userId && DIRECT_ACTIVE.has(norm(row.status)) && row.revoked_at === null);
}

/** Existing completion plus an unrevoked prior grant permits historical records only. */
export async function hasCompletedLearnerRecordAccess(db, userId) {
  if (!userId) return false;
  const rows = await readAdmissionRows('program_enrollments', () => db.from('program_enrollments')
    .select('user_id,student_id,status,access_status,access_granted_at,revoked_at,cancelled_at,suspended_at,refunded_at')
    .or(`user_id.eq.${userId},student_id.eq.${userId}`).limit(200));
  return rows.some(row => (row.user_id === userId || row.student_id === userId)
    && (!row.user_id || row.user_id === userId) && (!row.student_id || row.student_id === userId)
    && norm(row.status) === 'completed' && ACCESS.has(norm(row.access_status)) && Boolean(row.access_granted_at)
    && row.revoked_at === null && row.cancelled_at === null && row.suspended_at === null && row.refunded_at === null);
}
