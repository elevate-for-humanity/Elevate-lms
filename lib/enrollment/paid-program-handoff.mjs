import { isApprovedPaidEnrollment } from '../learner/approved-paid-admission.mjs';

// Pure read-only handoff decision. Payment verification and row ownership
// are established by verifyPaidApplication; repeat the exact binding
// here so a different paid invoice or school order cannot advertise access.
export function paidProgramDashboardReady(evidence, schoolRegistration = false) {
  const { user, invoice, enrollment, program } = evidence || {};
  if (schoolRegistration || !user?.id || !invoice?.id || !program?.id || !enrollment?.id) return false;
  const payload = invoice.fulfillment_payload;
  return Boolean(
    invoice.status === 'paid' && invoice.customer_external_key === `user:${user.id}` &&
    invoice.fulfillment_type === 'program_enrollment' &&
    payload?.student_id === user.id && payload.enrollment_id === enrollment.id &&
    payload.program_id === program.id && enrollment.student_id === user.id &&
    enrollment.program_id === program.id && enrollment.payment_reference === invoice.id &&
    enrollment.funding_source === 'self_pay' && enrollment.status === 'active' &&
    enrollment.payment_status === 'paid' && enrollment.paused_at === null &&
    isApprovedPaidEnrollment(enrollment)
  );
}
