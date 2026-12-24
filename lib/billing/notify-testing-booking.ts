import { sendEmail } from '@/lib/email/sendgrid';
import { TESTING_CENTER, TESTING_EMAIL } from '@/lib/testing/testing-config';
import { testingAppointmentLabel } from '@/lib/testing/booking-calendar';

const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );

interface TestingBookingNotice {
  exam_name: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  participant_count?: number | null;
  confirmation_code: string;
  slot_id: string;
}

/**
 * Elevate-side notification for a confirmed testing booking — the leg the
 * fulfillment flow was missing: a paid booking emailed only the
 * test-taker, so the Testing Center never learned a booking existed
 * unless someone opened the dashboard.
 *
 * Two deliveries, both idempotent so a fulfillment retry completes
 * whichever leg failed instead of duplicating the one that succeeded:
 *  1. A durable `admin_alerts` row (visible on the admin dashboard),
 *     deduplicated on the billing invoice id in its metadata.
 *  2. An email to the Testing Center inbox, deduplicated through
 *     `email_logs` exactly like notifyAdminOfStudentPayment.
 * Called only by the confirmed-payment fulfillment worker.
 */
export async function notifyAdminOfTestingBooking(
  db: any,
  invoiceId: string,
  booking: TestingBookingNotice,
  slot: { start_time: string; end_time: string; location?: string | null },
) {
  const appointment = testingAppointmentLabel(slot.start_time);
  const candidate =
    `${booking.first_name ?? ''} ${booking.last_name ?? ''}`.trim() || 'Test taker';
  const location = slot.location || TESTING_CENTER.address;

  const priorAlert = await db
    .from('admin_alerts')
    .select('id')
    .eq('alert_type', 'testing_booking_confirmed')
    .eq('metadata->>billing_invoice_id', invoiceId)
    .limit(1);
  if (priorAlert.error) throw new Error(priorAlert.error.message);
  if (!priorAlert.data?.length) {
    const alert = await db.from('admin_alerts').insert({
      alert_type: 'testing_booking_confirmed',
      severity: 'info',
      message: `New testing booking: ${booking.exam_name} — ${candidate} — ${appointment} — confirmation ${booking.confirmation_code}`,
      metadata: {
        billing_invoice_id: invoiceId,
        exam_name: booking.exam_name,
        candidate_name: candidate,
        candidate_email: booking.email ?? null,
        participant_count: booking.participant_count ?? 1,
        confirmation_code: booking.confirmation_code,
        slot_id: booking.slot_id,
        start_time: slot.start_time,
        end_time: slot.end_time,
        location,
      },
      created_at: new Date().toISOString(),
    });
    if (alert.error) throw new Error(alert.error.message);
  }

  const recipient = TESTING_EMAIL.adminEmail;
  const subject = `New testing booking — ${booking.exam_name} — ${booking.confirmation_code} [${invoiceId}]`;
  const priorEmail = await db
    .from('email_logs')
    .select('id')
    .eq('subject', subject)
    .eq('recipient_email', recipient)
    .eq('status', 'accepted')
    .limit(1);
  if (priorEmail.error) throw new Error(priorEmail.error.message);
  if (priorEmail.data?.length) return;

  const message = await sendEmail({
    to: recipient,
    from: TESTING_EMAIL.from,
    subject,
    html: `<h2>New testing booking confirmed</h2>
      <p><strong>Exam:</strong> ${escapeHtml(booking.exam_name)}</p>
      <p><strong>Appointment:</strong> ${escapeHtml(appointment)}</p>
      <p><strong>Location:</strong> ${escapeHtml(location)}</p>
      <p><strong>Test taker:</strong> ${escapeHtml(candidate)} (${escapeHtml(booking.email ?? 'no email on file')})</p>
      <p><strong>Test takers:</strong> ${escapeHtml(booking.participant_count ?? 1)}</p>
      <p><strong>Confirmation code:</strong> ${escapeHtml(booking.confirmation_code)}</p>
      <p><strong>Invoice reference:</strong> ${escapeHtml(invoiceId)}</p>
      <p>The seat is reserved and the appointment is on the Testing Center schedule.
      No action is needed unless the appointment changes.</p>
      <p><a href="https://admin.elevateforhumanity.org/testing-center">Open the Testing Center schedule</a></p>`,
  });
  if (!message.success) throw new Error(message.error || 'Testing booking notification failed.');
}
