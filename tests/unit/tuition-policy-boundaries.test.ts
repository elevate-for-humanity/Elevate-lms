import { describe, it, expect } from 'vitest';
import {
  TUITION_LATE_FEE_POLICY,
  tuitionLateFeeDecision,
} from '../../lib/billing/tuition-late-fee-policy';
import { TUITION_FINANCING_POLICY } from '../../lib/policies/tuition-financing-policy';

/**
 * The owner's tuition financing policy is the rule: $50 per missed
 * payment after a 7-day grace period (owner order Jan 1, 2027, reaffirmed
 * Jan 2, 2027). An earlier prospective schedule ($10/day after 3 days,
 * $25 reactivation, signed-disclosure gate) contradicted it and was
 * removed — these tests pin the owner's rule so it cannot drift back.
 */
describe('owner tuition late-fee policy', () => {
  it('takes its numbers from the tuition financing policy of record', () => {
    const terms = TUITION_FINANCING_POLICY.paymentOptions.internalInstallmentPlan.terms;
    expect(TUITION_LATE_FEE_POLICY.gracePeriodDays).toBe(terms.gracePeriodDays);
    expect(TUITION_LATE_FEE_POLICY.lateFeeCents).toBe(terms.lateFeeAmount * 100);
    expect(TUITION_LATE_FEE_POLICY.gracePeriodDays).toBe(7);
    expect(TUITION_LATE_FEE_POLICY.lateFeeCents).toBe(5000);
  });

  it('charges nothing inside the 7-day grace period', () => {
    const base = { dueDate: '2027-01-01', outstandingCents: 8423 };
    expect(tuitionLateFeeDecision({ ...base, asOfDate: '2027-01-01' }).lateFeeCents).toBe(0);
    expect(tuitionLateFeeDecision({ ...base, asOfDate: '2027-01-08' })).toMatchObject({
      daysOverdue: 7,
      gracePassed: false,
      lateFeeCents: 0,
    });
  });

  it('charges one flat $50 fee once grace has passed — never per day', () => {
    const base = { dueDate: '2027-01-01', outstandingCents: 8423 };
    expect(tuitionLateFeeDecision({ ...base, asOfDate: '2027-01-09' })).toMatchObject({
      daysOverdue: 8,
      gracePassed: true,
      lateFeeCents: 5000,
    });
    expect(tuitionLateFeeDecision({ ...base, asOfDate: '2027-03-01' }).lateFeeCents).toBe(5000);
  });

  it('never charges funded tuition or a settled balance', () => {
    const base = { dueDate: '2027-01-01', asOfDate: '2027-02-01' };
    expect(tuitionLateFeeDecision({ ...base, outstandingCents: 8423, funded: true }).lateFeeCents).toBe(0);
    expect(tuitionLateFeeDecision({ ...base, outstandingCents: 0 }).lateFeeCents).toBe(0);
  });
});
