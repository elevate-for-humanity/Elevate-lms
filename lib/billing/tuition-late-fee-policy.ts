import { TUITION_FINANCING_POLICY } from '@/lib/policies/tuition-financing-policy';

/**
 * Tuition late-fee rule — the owner's standing tuition financing policy
 * (lib/policies/tuition-financing-policy.ts, internal installment plan
 * terms; owner order Jan 1, 2027, reaffirmed Jan 2, 2027):
 *
 *   - $50 per missed payment,
 *   - after a 7-day grace period,
 *   - charged once per missed payment (never per day, never twice),
 *   - self-pay tuition only: workforce-funded amounts (WIOA / WorkOne /
 *     WRG / agency voucher) are never charged a late fee.
 *
 * This module previously carried a different, prospective-only schedule
 * ($10/day after a 3-day grace, $25 reactivation, signed-disclosure gate,
 * "legal review required before charging"). That schedule was never the
 * owner's rule and contradicted the financing policy of record, so it was
 * removed on the owner's order (Jan 2, 2027): the financing policy governs
 * and this module now states exactly that rule, reading its numbers from
 * the policy file so the two can never drift apart again.
 */
const installmentTerms =
  TUITION_FINANCING_POLICY.paymentOptions.internalInstallmentPlan.terms;

export const TUITION_LATE_FEE_POLICY = {
  /** Version of the owner's rule as enforced by the billing machinery. */
  version: 'owner-tuition-financing-2027-01-01',
  gracePeriodDays: installmentTerms.gracePeriodDays,
  /** Flat fee per missed payment, charged once per invoice. */
  lateFeeCents: Math.round(installmentTerms.lateFeeAmount * 100),
  appliesTo: 'self_pay_tuition_invoice',
} as const;

/** The QuickBooks catalog item every late fee is billed under. */
export const LATE_FEE_ITEM_NAME = 'Elevate | tuition-late-fee';

/** The line description written on the student's invoice. */
export const LATE_FEE_LINE_DESCRIPTION =
  'Late fee — tuition payment not received within the 7-day grace period ' +
  '(tuition financing policy: $50 per missed payment).';

/** Calendar days late; date-only arithmetic avoids timezone/DST errors. */
export function tuitionDaysOverdue(dueDate: string, asOfDate: string): number {
  const valid = (s: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
  if (!valid(dueDate) || !valid(asOfDate))
    throw new Error('Valid YYYY-MM-DD dates required');
  return Math.max(
    0,
    Math.floor(
      (Date.parse(asOfDate + 'T00:00:00Z') - Date.parse(dueDate + 'T00:00:00Z')) / 86400000,
    ),
  );
}

/**
 * The late-fee decision for one invoice: the flat fee is owed once the
 * payment is past its grace period (more than `gracePeriodDays` whole
 * days overdue) with a balance still outstanding, and the amount is
 * personally owed by the student (never workforce-funded).
 */
export function tuitionLateFeeDecision(input: {
  dueDate: string;
  asOfDate: string;
  outstandingCents: number;
  funded?: boolean;
}): { daysOverdue: number; gracePassed: boolean; lateFeeCents: number } {
  const daysOverdue = tuitionDaysOverdue(input.dueDate, input.asOfDate);
  const gracePassed = daysOverdue > TUITION_LATE_FEE_POLICY.gracePeriodDays;
  const eligible = gracePassed && !input.funded && input.outstandingCents > 0;
  return {
    daysOverdue,
    gracePassed,
    lateFeeCents: eligible ? TUITION_LATE_FEE_POLICY.lateFeeCents : 0,
  };
}
