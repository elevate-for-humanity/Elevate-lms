import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { paidInvoiceMatchesProgram } from '@/lib/programs/paid-intake-policy.mjs';
import { getInitialProgramInvoiceCents } from '@/lib/programs/deposit-policy';
import { isApprovedPaidEnrollment, isStateFunded } from '@/lib/learner/approved-paid-admission.mjs';
import { APPROVED_LEARNER_DASHBOARD_URL } from '@/lib/enrollment/paid-admission-response';
import { queuePaidProgramWelcome } from './apprenticeship-welcome';
import { activateProgramInstallments } from '@/lib/billing/activate-program-installments';
import { ensureProgramInstallmentSchedule } from '@/lib/billing/ensure-program-installment-schedule';
import { initialTuitionPaymentSummary } from '@/lib/billing/enrollment-payment-summary';
import { assembleApplicationIdentity } from '@/lib/identity/application-identity';

// A verified, owned payment may release a legacy manual-review enrollment.
const PAID_APPLICATION_ENROLLMENT_STATUSES = ['checkout_pending', 'pending', 'pending_approval', 'active'];

/** A URL parameter is a locator, never evidence of payment or ownership. */
export async function verifyPaidApplication(programSlug: string, invoiceId?: string) {
  // An unpaid entry has no invoice to verify. Do not make checkout navigation
  // depend on the authentication provider when payment proof is absent.
  if (!invoiceId) return null;
  const client = await createClient();
  const verified = await getVerifiedUser(client);
  const user = verified.user;
  if (!user) return null;
  const db = await requireAdminClient();
  const [invoice, program] = await Promise.all([
    db.from('billing_invoices').select('*').eq('id', invoiceId).maybeSingle(),
    db.from('programs').select('id,slug,title,is_apprenticeship,is_free,price,tuition,total_cost')
      .eq('slug', programSlug).eq('published', true).eq('is_active', true).maybeSingle(),
  ]);
  if (invoice.error || program.error) throw new Error('Payment verification is temporarily unavailable.');
  if (!program.data) return null;
  const row = invoice.data;
  const payload = row?.fulfillment_payload || {};
  const tuition = Math.round(Number(program.data?.price ?? program.data?.tuition ?? program.data?.total_cost ?? 0) * 100);
  const required = Number(payload.required_amount_cents ?? getInitialProgramInvoiceCents(programSlug, tuition));
  if (!row?.paid_at || !Number.isFinite(Date.parse(row.paid_at)) ||
      payload.student_id !== user.id || !payload.enrollment_id ||
      !Number.isSafeInteger(required) || required <= 0 || row.total_cents < required ||
      !paidInvoiceMatchesProgram(row, program.data, user.email)) return null;
  const enrollment = await db.from('program_enrollments')
    .select('id,status,student_id,program_id,revoked_at,cancelled_at,suspended_at,refunded_at,paused_at,next_required_action,access_granted_at,access_status,funding_source,funding_verified,eligibility_status,self_pay_application_verified_at,approved_at,approved_by,payment_reference,payment_status').eq('id', payload.enrollment_id)
    .eq('student_id', user.id).eq('program_id', program.data.id).maybeSingle();
  if (enrollment.error) throw new Error('Enrollment verification is temporarily unavailable.');
  if (!enrollment.data || enrollment.data.revoked_at || enrollment.data.cancelled_at ||
      enrollment.data.suspended_at || enrollment.data.refunded_at || isStateFunded(enrollment.data.funding_source) ||
      !PAID_APPLICATION_ENROLLMENT_STATUSES.includes(enrollment.data.status)) return null;
  return { db, user, invoice: row, enrollment: enrollment.data, program: program.data };
}

/** Called only after a full application is saved against verified payment. Retryable and idempotent. */
export async function activatePaidApplication(evidence: NonNullable<Awaited<ReturnType<typeof verifyPaidApplication>>>, applicationId: string) {
  const { db, user, invoice, enrollment, program } = evidence;
  if (enrollment.status === 'active' && enrollment.payment_reference !== invoice.id) {
    throw new Error('Active enrollment payment reference requires administrator review.');
  }
  const now = new Date().toISOString();
  const tuitionCents = Number(invoice.fulfillment_payload?.total_tuition_cents ?? Math.round(Number(program.price ?? program.tuition ?? program.total_cost ?? 0) * 100));
  const apprentice = program.is_apprenticeship || /apprentice/i.test(program.slug);
  const profile = await db.from('profiles').update({
    enrollment_status: 'active', ...(apprentice ? { portal_type: 'apprentice' } : {}), updated_at: now,
  }).eq('id', user.id).eq('is_active', true).select('id').single();
  if (profile.error || !profile.data) throw new Error('Dashboard activation could not be completed.');
  const alreadyAdmitted = isApprovedPaidEnrollment(enrollment);
  if (!alreadyAdmitted) {
    const activated = await db.from('program_enrollments').update({
      status: 'active', payment_status: 'paid', enrollment_state: 'active', access_status: 'active',
      amount_paid_cents: invoice.total_cents, payment_reference: invoice.id, funding_source: 'self_pay',
      ...initialTuitionPaymentSummary(invoice.total_cents, tuitionCents),
      access_granted_at: now, self_pay_application_verified_at: now,
      next_required_action: 'ONBOARDING', updated_at: now,
    }).eq('id', enrollment.id).eq('student_id', user.id).eq('program_id', program.id).is('revoked_at', null)
      .is('cancelled_at', null).is('suspended_at', null).is('refunded_at', null)
      .in('status', PAID_APPLICATION_ENROLLMENT_STATUSES).select('id').single();
    if (activated.error) throw new Error('Enrollment activation could not be completed. Please retry this application.');
  }
  const application = await db.from('applications').update({
    user_id: user.id, enrollment_id: enrollment.id, status: 'enrolled', payment_status: 'paid',
    payment_provider: invoice.provider, payment_amount_cents: invoice.total_cents,
    payment_received_at: invoice.paid_at, payment_reference: invoice.id,
    intake_stage: 'enrollment', updated_at: now,
  }).eq('id', applicationId).select('id').single();
  if (application.error) throw new Error('Full application payment could not be linked.');
  // Identity assembly (owner rule, Dec 7 2026): a paid self-enrollment
  // activates with the identity packet the application collected — fill the
  // profile from the application and auto-approve a complete packet in the
  // same run. Best-effort; never fails the activation.
  const { data: applicationRow } = await db.from('applications').select('*').eq('id', applicationId).maybeSingle();
  if (applicationRow) {
    await assembleApplicationIdentity(db, { userId: user.id, application: applicationRow });
  }
  await activateProgramInstallments(db, {
    userId: user.id, programId: program.id, invoiceId: invoice.id,
    paidCents: Number(invoice.total_cents),
    tuitionCents,
  });
  // Activation alone used to strand self-pay students: the schedule was
  // only ever created on the checkout route's installments branch, so an
  // application-path activation with a balance left the student with no
  // billing schedule at all (fix program J-02, Dec 30 2026). Assert one
  // exists; an existing schedule — including an owner-ordered pause — is
  // never modified by the assertion.
  const profileRow = await db.from('profiles')
    .select('full_name,email')
    .eq('id', user.id)
    .maybeSingle();
  await ensureProgramInstallmentSchedule(db, {
    userId: user.id,
    programId: program.id,
    programSlug: program.slug,
    programTitle: program.title ?? program.slug,
    enrollmentId: enrollment.id,
    invoiceId: invoice.id,
    customerName: profileRow.data?.full_name || user.email || 'Student',
    customerEmail: profileRow.data?.email || user.email || '',
    paidCents: Number(invoice.total_cents),
    tuitionCents,
  });
  await queuePaidProgramWelcome(db, enrollment.id);
  return APPROVED_LEARNER_DASHBOARD_URL;
}
