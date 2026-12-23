import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (relativePath: string) =>
  readFileSync(path.resolve(relativePath), 'utf8');

describe('program payment application handoff contract', () => {
  // This source contract guards the full-payment application handoff before browser hydration.
  it('starts enrollment at the canonical application without partial-payment choices', () => {
    const programPage = source('components/programs/ProgramDetailPage.tsx');

    expect(programPage).toContain('href={applicationHref}');
    expect(programPage).not.toContain("paymentSelectionHref('plan')");
    expect(programPage).not.toContain("paymentSelectionHref('bnpl')");
  });

  it('preserves validated payment choices and funding through the redirect', () => {
    const redirectPage = source('apps/marketing/app/apply/student/page.tsx');

    expect(redirectPage).toContain("query.set('payment'");
    expect(redirectPage).toContain("params?.payment === 'full'");
    expect(redirectPage).toContain("params?.payment === 'plan'");
    expect(redirectPage).toContain("params?.payment === 'bnpl'");
    expect(redirectPage).not.toContain("payment === 'full') query.set");
    expect(redirectPage).toContain("['self_pay', 'workone', 'wioa', 'grant', 'employer']");
    expect(redirectPage).toContain("query.set('funding'");
    expect(redirectPage).toContain("query.set('billing_invoice_id'");
  });

  it('shows full tuition through PayPal and no payment-plan or BNPL choice', () => {
    const interviewPage = source('apps/marketing/app/apply/student/interview/page.tsx');
    const calculator = source('components/programs/PaymentPlanCalculator.tsx');

    expect(interviewPage).toContain('verifyPaidApplication(initialProgram, paymentSessionId)');
    expect(interviewPage).toContain("...(paymentPreference ? { payment: paymentPreference } : {})");
    expect(interviewPage).toContain("...(fundingPreference ? { funding: fundingPreference } : {})");
    expect(calculator).toContain("payment_plan: 'full', payment_method: 'paypal'");
    expect(calculator).not.toMatch(/deposit|installment|bnpl/i);
  });
});
