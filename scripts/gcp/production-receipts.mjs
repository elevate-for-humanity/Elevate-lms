import { isBlockedExternalTraining } from '../../lib/curriculum/external-training-policy.mjs';
import { hasCertifiedRepair } from '../../lib/ai/runtime/repair-certification.server.mjs';
import { isApprovedPaidEnrollment } from '../../lib/learner/approved-paid-admission.mjs';

// Never export raw verification JSON, payment details, IDs or student records.
export function repairCoverage(rows) {
  const result = { total: rows.length, certified: 0, blocked: 0, uncertified: 0, outstanding: 0 };
  for (const row of rows) {
    if (row.status === 'blocked') result.blocked++;
    else if (row.status !== 'verified') result.outstanding++;
    else if (row.verification?.auditCloseout?.verifiedRepair === false || !hasCertifiedRepair(row))
      result.uncertified++;
    else result.certified++;
  }
  return { ...result, ok: result.total > 0 && result.certified === result.total };
}

export function paidProgramCoverage(invoices, jobs, enrollments, schoolOrders) {
  const byEnrollment = new Map(enrollments.map(row => [row.id, row]));
  const byInvoice = new Map(jobs.map(job => [job.billing_invoice_id, job]));
  const schools = new Map(schoolOrders.map(row => [row.billing_invoice_id, row]));
  const counts = { paid: invoices.length, missingDelivery: 0, unmatched: 0, unconfirmedAccess: 0 };
  for (const invoice of invoices) {
    const job = byInvoice.get(invoice.id);
    const terms = invoice.fulfillment_payload;
    const enrollment = byEnrollment.get(terms?.enrollment_id);
    if (job?.status !== 'completed' || job.fulfillment_type !== 'program_enrollment') counts.missingDelivery++;
    if (!invoice.paid_at || !invoice.provider_invoice_id || !terms?.student_id ||
        invoice.customer_external_key !== 'user:' + terms.student_id ||
        !(Number(invoice.total_cents) > 0) || Number(terms.amount_cents) !== Number(invoice.total_cents) ||
        !enrollment || enrollment.student_id !== terms.student_id ||
        (terms.program_id && enrollment.program_id !== terms.program_id) ||
        enrollment.payment_reference !== invoice.id) {
      counts.unmatched++;
      continue;
    }
    // A partner school registration has a separate handoff. A hold must never
    // be cleared to make this check pass.
    const school = schools.get(invoice.id);
    if (terms.program_holder_id) {
      if (!school || school.student_id !== terms.student_id || school.enrollment_id !== enrollment.id ||
          school.program_holder_id !== terms.program_holder_id || school.program_id !== terms.program_id)
        counts.unmatched++;
    } else if (enrollment.paused_at || !isApprovedPaidEnrollment(enrollment)) counts.unconfirmedAccess++;
  }
  return { ...counts, ok: invoices.length > 0 && !counts.missingDelivery && !counts.unmatched && !counts.unconfirmedAccess };
}

// Read back the same catalog the learner can open. An old training_courses
// row alone cannot prove that /lms/courses/[courseId] resolves.
export function trainingLinkCoverage(activePrograms, links, publishedCourses, lessons, offerings) {
  const programs = new Set(activePrograms.map(p => p.id));
  const catalog = new Set(publishedCourses.map(c => c.id));
  const playable = new Set(lessons.filter(row => row.is_published === true).map(row => row.course_id));
  const active = links.filter(link => programs.has(link.program_id));
  const unresolved = active.filter(link => !catalog.has(link.course_id) || !playable.has(link.course_id));
  const restricted = offerings.filter(row => row.is_active && isBlockedExternalTraining(row));
  const counts = {
    activeLinks: active.length,
    unresolved: unresolved.length,
    requiredUnresolved: unresolved.filter(link => link.is_required).length,
    restrictedActive: restricted.length,
  };
  return { ...counts, ok: active.length > 0 && offerings.length > 0 && !unresolved.length && !restricted.length };
}
