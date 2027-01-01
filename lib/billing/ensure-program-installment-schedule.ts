import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { firstWeeklyInvoiceDate, installmentSchedule } from '@/lib/programs/installment-terms';

/**
 * Assert that an activated self-pay enrollment with a remaining tuition
 * balance HAS a billing schedule (owner rule, Dec 24 2026: automatic drafts
 * are required of every self-pay apprentice).
 *
 * Root cause this cures (Dec 30, 2026 fix program, item J-02): schedules
 * were created only when a student happened to pick the installments plan
 * on the checkout route. The application activation path
 * (activatePaidApplication) only *activated* a pre-existing paused schedule
 * and never created one, so a self-pay student who paid the deposit through
 * the application flow was activated with no schedule at all — the
 * "authorization never submitted, no subscription provisioned" failure
 * shape. Nine active self-pay enrollments carried a balance with no live
 * schedule when this was written.
 *
 * Semantics are deliberately conservative:
 * - Insert-only. If ANY schedule already exists for the enrollment (any
 *   status, any era's canonical key — matched by the enrollment key, not
 *   the product key), it is left exactly as it stands. An owner's ordered
 *   pause (e.g. Angel's) or a student's existing PayPal authorization state
 *   is never overwritten by this assertion.
 * - The schedule created is a QuickBooks manual-invoice schedule — the
 *   rail that works without further student action. Upgrading it to
 *   automatic PayPal drafts still runs through the existing
 *   draft-agreement authorization flow, unchanged.
 * - Terms come from the single source, lib/programs/installment-terms
 *   (installmentSchedule), exactly as the checkout route computes them.
 */
export async function ensureProgramInstallmentSchedule(
  db: SupabaseClient,
  input: {
    userId: string;
    programId: string;
    programSlug: string;
    programTitle: string;
    enrollmentId: string;
    invoiceId: string;
    customerName: string;
    customerEmail: string;
    paidCents: number;
    tuitionCents: number;
  },
): Promise<'created' | 'exists' | 'not-needed'> {
  if (input.tuitionCents <= 0 || input.paidCents >= input.tuitionCents) return 'not-needed';
  const balanceCents = input.tuitionCents - input.paidCents;
  const terms = installmentSchedule(input.programSlug, balanceCents);
  if (!terms.installmentCount || !terms.installmentCents) return 'not-needed';

  const byColumn = await db
    .from('billing_schedules')
    .select('id')
    .eq('enrollment_id', input.enrollmentId)
    .limit(1);
  if (byColumn.error) throw new Error('The payment schedule could not be verified.');
  if (byColumn.data && byColumn.data.length > 0) return 'exists';
  const byPayload = await db
    .from('billing_schedules')
    .select('id')
    .eq('fulfillment_payload->>enrollment_id', input.enrollmentId)
    .limit(1);
  if (byPayload.error) throw new Error('The payment schedule could not be verified.');
  if (byPayload.data && byPayload.data.length > 0) return 'exists';

  const weekly = terms.cadence === 'weekly';
  const next = new Date();
  next.setUTCMonth(next.getUTCMonth() + 1);
  const inserted = await db.from('billing_schedules').insert({
    customer_external_key: `user:${input.userId}`,
    customer_name: input.customerName,
    customer_email: input.customerEmail,
    canonical_product_key: `program-installments-${input.programId}`,
    product_name: `${input.programTitle} installment`,
    provider: 'quickbooks',
    collection_mode: 'manual_invoice',
    amount_cents: terms.installmentCents,
    cadence: weekly ? 'weekly' : 'monthly',
    next_invoice_date: weekly ? firstWeeklyInvoiceDate() : next.toISOString().slice(0, 10),
    remaining_invoices: terms.installmentCount,
    status: 'active',
    enrollment_id: input.enrollmentId,
    fulfillment_type: 'tuition_payment',
    fulfillment_payload: {
      enrollment_id: input.enrollmentId,
      user_id: input.userId,
      amount_cents: terms.installmentCents,
      remaining_tuition_cents: balanceCents,
      initial_invoice_id: input.invoiceId,
      initial_payment_amount_cents: input.paidCents,
      total_tuition_cents: input.tuitionCents,
      program_id: input.programId,
      program_slug: input.programSlug,
      student_id: input.userId,
    },
    updated_at: new Date().toISOString(),
  });
  if (inserted.error) {
    // A concurrent activation created the schedule first (unique key on
    // provider + customer + product): the assertion is satisfied.
    if ((inserted.error as { code?: string }).code === '23505') return 'exists';
    throw new Error('The payment schedule could not be created.');
  }
  return 'created';
}
