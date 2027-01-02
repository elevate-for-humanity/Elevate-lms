import { sendEmail } from '@/lib/email/sendgrid';
import { enqueueNotification } from '@/lib/notifications';
import { logger } from '@/lib/logger';

const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );

export const CHECKOUT_STARTED_ALERT_TYPE = 'Checkout Started';

export interface CheckoutStartedNotice {
  enrollmentId: string;
  studentName?: string | null;
  studentEmail?: string | null;
  programTitle?: string | null;
  programSlug?: string | null;
  fundingSource: string;
  /** Amount the student is being charged at checkout entry, in cents. */
  amountCents: number;
  totalTuitionCents?: number | null;
  paymentPlan?: string | null;
  paymentMethod?: string | null;
  /** Billing invoice row id (billing_invoices.id), when an invoice was created. */
  billingInvoiceId?: string | null;
  /** Provider invoice id (e.g. QuickBooks), when an invoice was created. */
  providerInvoiceId?: string | null;
  /** How the checkout started: paid invoice, funding-authorization request, or free enrollment. */
  checkoutKind: 'paid_checkout' | 'funding_authorization' | 'free_enrollment';
}

export interface CheckoutStartedResult {
  outboxEnqueued: boolean;
  emailSent: boolean;
  deduped: boolean;
}

/** Admissions/admin recipient, following notifyAdminOfStudentPayment and the
 *  existing admin_alert outbox rows (both default to the same inbox). */
export function checkoutStartedRecipient(): string {
  return (
    process.env.ADMISSIONS_NOTIFICATION_EMAIL ||
    process.env.ADMIN_EMAIL ||
    'elevate4humanityedu@gmail.com'
  );
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/**
 * Admin notification that a student has entered/started a program checkout —
 * the entry leg that notifyAdminOfStudentPayment (confirmed payment) does not
 * cover. Wired into the existing notification machinery only:
 *  1. A `notification_outbox` row via enqueueNotification with the existing
 *     'admin_alert' template key and the template_data shape the production
 *     admin_alert rows already use ({ alert_type, message, details,
 *     action_url, action_label }), addressed to the admissions/admin inbox.
 *  2. An admissions email via SendGrid, exactly like
 *     notifyAdminOfStudentPayment.
 *
 * Both legs are deduplicated per enrollment so a checkout retry (the
 * canonical route reuses a checkout_pending enrollment and an idempotent
 * invoice) never spams: the outbox leg checks for a prior admin_alert row
 * for this enrollment + alert_type, and the email leg mirrors
 * notify-student-payment's email_logs lookup on subject + recipient.
 *
 * This function NEVER throws: a notification failure must not fail or delay
 * a checkout. Callers also wrap it defensively.
 */
export async function notifyAdminOfCheckoutStarted(
  db: any,
  notice: CheckoutStartedNotice,
): Promise<CheckoutStartedResult> {
  const result: CheckoutStartedResult = { outboxEnqueued: false, emailSent: false, deduped: false };
  const recipient = checkoutStartedRecipient();
  const student = notice.studentName || 'Student';
  const studentEmail = notice.studentEmail || 'See enrollment record';
  const program = notice.programTitle || notice.programSlug || 'See enrollment record';
  const amount = Number.isSafeInteger(notice.amountCents) && notice.amountCents > 0 ? notice.amountCents : 0;

  // ---- Leg 1: notification_outbox via enqueueNotification (admin_alert) ----
  try {
    const prior = await db
      .from('notification_outbox')
      .select('id')
      .eq('template_key', 'admin_alert')
      .eq('entity_type', 'program_enrollment')
      .eq('entity_id', notice.enrollmentId)
      .eq('template_data->>alert_type', CHECKOUT_STARTED_ALERT_TYPE)
      .limit(1);
    if (prior.error) throw new Error(prior.error.message);
    if (prior.data?.length) {
      result.deduped = true;
    } else {
      const details = [
        `Student: ${student} (${studentEmail})`,
        `Program: ${program}${notice.programSlug ? ` (${notice.programSlug})` : ''}`,
        `Funding source: ${notice.fundingSource}`,
        `Amount at checkout: ${money(amount)}`,
        ...(notice.totalTuitionCents != null
          ? [`Total tuition: ${money(notice.totalTuitionCents)}`]
          : []),
        ...(notice.paymentPlan ? [`Payment plan: ${notice.paymentPlan}`] : []),
        ...(notice.paymentMethod ? [`Payment method: ${notice.paymentMethod}`] : []),
        `Checkout type: ${notice.checkoutKind}`,
        `Enrollment reference: ${notice.enrollmentId}`,
        ...(notice.providerInvoiceId ? [`Invoice reference: ${notice.providerInvoiceId}`] : []),
      ].join('\n');
      const enqueuedId = await enqueueNotification({
        toEmail: recipient,
        templateKey: 'admin_alert',
        templateData: {
          alert_type: CHECKOUT_STARTED_ALERT_TYPE,
          message: `${student} started checkout for ${program} (${notice.fundingSource}, ${money(amount)} at checkout). No payment has been confirmed yet.`,
          details,
          action_url: 'https://admin.elevateforhumanity.org/enrollments',
          action_label: 'Review Enrollment',
        },
        entityType: 'program_enrollment',
        entityId: notice.enrollmentId,
      });
      if (enqueuedId) result.outboxEnqueued = true;
      else logger.error('Checkout-started outbox enqueue returned no id', { enrollmentId: notice.enrollmentId });
    }
  } catch (error) {
    logger.error(
      'Checkout-started admin outbox notification failed',
      error instanceof Error ? error : new Error(String(error)),
      { enrollmentId: notice.enrollmentId },
    );
  }

  // ---- Leg 2: admissions email, deduped via email_logs (student-payment pattern) ----
  try {
    const subject = `Checkout started — ${program} [${notice.enrollmentId}]`;
    const prior = await db
      .from('email_logs')
      .select('id')
      .eq('subject', subject)
      .eq('recipient_email', recipient)
      .eq('status', 'accepted')
      .limit(1);
    if (prior.error) throw new Error(prior.error.message);
    if (prior.data?.length) {
      result.deduped = true;
    } else {
      const message = await sendEmail({
        to: recipient,
        subject,
        html: `<h2>Student started checkout</h2>
      <p><strong>Student:</strong> ${escapeHtml(student)} (${escapeHtml(studentEmail)})</p>
      <p><strong>Program:</strong> ${escapeHtml(program)}${notice.programSlug ? ` (${escapeHtml(notice.programSlug)})` : ''}</p>
      <p><strong>Funding source:</strong> ${escapeHtml(notice.fundingSource)}</p>
      <p><strong>Amount at checkout:</strong> ${escapeHtml(money(amount))}</p>
      ${notice.totalTuitionCents != null ? `<p><strong>Total tuition:</strong> ${escapeHtml(money(notice.totalTuitionCents))}</p>` : ''}
      ${notice.paymentPlan ? `<p><strong>Payment plan:</strong> ${escapeHtml(notice.paymentPlan)}</p>` : ''}
      ${notice.providerInvoiceId ? `<p><strong>Invoice reference:</strong> ${escapeHtml(notice.providerInvoiceId)}</p>` : ''}
      <p><strong>Enrollment reference:</strong> ${escapeHtml(notice.enrollmentId)}</p>
      <p>This is a checkout-entry notice only: no payment has been confirmed yet.
      A separate notice is sent when a payment is confirmed. Watch for completion,
      and follow up with the student if the checkout is abandoned.</p>
      <p><a href="https://admin.elevateforhumanity.org/enrollments">Open admin enrollments</a></p>`,
      });
      if (!message.success) throw new Error(message.error || 'Checkout-started admin email failed.');
      result.emailSent = true;
    }
  } catch (error) {
    logger.error(
      'Checkout-started admin email notification failed',
      error instanceof Error ? error : new Error(String(error)),
      { enrollmentId: notice.enrollmentId },
    );
  }

  return result;
}
