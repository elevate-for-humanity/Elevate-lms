import 'server-only';

/**
 * Canonical activation for a paid partner (program-holder) LMS enrollment.
 *
 * Payout unification (Dec 13, 2026): the partner payment session writes its
 * QuickBooks invoice with fulfillment type 'partner_certification_enrollment',
 * and the single reconciliation dispatcher (lib/billing/fulfillment) fulfills
 * it through this helper. The legacy handlePaymentSuccess in
 * lib/partner-workflows/payments delegates here too, so the enrollment row is
 * activated in exactly one way no matter which trigger confirms the payment.
 */
export async function activatePartnerLmsEnrollment(
  db: any,
  enrollmentId: string,
): Promise<{ providerId: string; studentId: string }> {
  if (!enrollmentId) throw new Error('Partner enrollment id is required');
  const { data: enrollment, error } = await db
    .from('partner_lms_enrollments')
    .select('id,provider_id,student_id')
    .eq('id', enrollmentId)
    .maybeSingle();
  if (error || !enrollment) throw new Error('Partner enrollment was not found');
  const { error: updateError } = await db
    .from('partner_lms_enrollments')
    .update({
      status: 'active',
      payment_status: 'paid',
      payment_completed_at: new Date().toISOString(),
    })
    .eq('id', enrollment.id);
  if (updateError) throw new Error(updateError.message);
  return { providerId: enrollment.provider_id, studentId: enrollment.student_id };
}
