import fs from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import AutopayRequirementNotice from '@/components/apply/AutopayRequirementNotice';
import { MandatoryBillingSetup } from '@/components/learner/MandatoryBillingSetup';
import { resolveLearnerBillingRequirement } from '@/lib/billing/learner-billing-requirement';
import { TUITION_LATE_FEE_POLICY } from '@/lib/billing/tuition-late-fee-policy';

vi.mock('@/components/payments/AffirmInvoiceButton', () => ({
  AffirmInvoiceButton: () => null,
}));

const payPalCalls = vi.hoisted(() => ({ requests: [] as Array<{ path: string; body?: string }> }));
vi.mock('@/lib/integrations/paypal-client', () => ({
  payPalRequest: async (requestPath: string, init?: { body?: string }) => {
    payPalCalls.requests.push({ path: requestPath, body: init?.body });
    if (requestPath === '/v1/billing/subscriptions') {
      return {
        id: 'SUB-TEST-1',
        links: [{ rel: 'approve', href: 'https://www.paypal.com/approve?token=SUB-TEST-1' }],
      };
    }
    throw new Error(`Unexpected PayPal request in test: ${requestPath}`);
  },
}));

const OWNER_DISCLOSURE =
  'Automatic payments are required for self-pay students. After you pay your $600 deposit, ' +
  'you will sign the recurring-payment paperwork and set up automatic payments for your weekly ' +
  'installments before you start. If a payment is missed, you have a 7-day grace period; after ' +
  'that, a one-time $50 late fee is added to the invoice for that missed payment. This ' +
  'requirement does not apply to students funded by an agency or program.';

// The same approved paragraph with the program's own figures substituted —
// CNA is the owner's ruled $550 deposit + three monthly payments of $550 on
// the $2,200 tuition (deposit-policy.ts / installment-terms.ts).
const CNA_DISCLOSURE =
  'Automatic payments are required for self-pay students. After you pay your $550 deposit, ' +
  'you will sign the recurring-payment paperwork and set up automatic payments for your three ' +
  'monthly installments of $550 before you start. If a payment is missed, you have a 7-day ' +
  'grace period; after that, a one-time $50 late fee is added to the invoice for that missed ' +
  'payment. This requirement does not apply to students funded by an agency or program.';

// Cosmetology: the ruled $600 deposit + $100/week on the $6,000 tuition.
const COSMETOLOGY_DISCLOSURE =
  'Automatic payments are required for self-pay students. After you pay your $600 deposit, ' +
  'you will sign the recurring-payment paperwork and set up automatic payments for your weekly ' +
  'installments of $100 before you start. If a payment is missed, you have a 7-day grace ' +
  'period; after that, a one-time $50 late fee is added to the invoice for that missed ' +
  'payment. This requirement does not apply to students funded by an agency or program.';

// A generic program (Medical Assistant, $5,000): the generic deposit rule
// (a quarter of tuition) and the generic three-monthly split, both from
// lib/programs/installment-terms — the same source checkout charges from.
const GENERIC_DISCLOSURE =
  'Automatic payments are required for self-pay students. After you pay your $1,250 deposit, ' +
  'you will sign the recurring-payment paperwork and set up automatic payments for your three ' +
  'monthly installments of $1,250 before you start. If a payment is missed, you have a 7-day ' +
  'grace period; after that, a one-time $50 late fee is added to the invoice for that missed ' +
  'payment. This requirement does not apply to students funded by an agency or program.';

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('autopay-at-start disclosure (application, pre-deposit)', () => {
  it('renders the owner-approved paragraph verbatim when no program figures are on the surface', () => {
    const text = textOf(renderToStaticMarkup(<AutopayRequirementNotice />));
    expect(text).toContain(OWNER_DISCLOSURE);
  });

  it('quotes CNA\u2019s own ruled terms: $550 deposit, three monthly installments of $550', () => {
    const text = textOf(
      renderToStaticMarkup(<AutopayRequirementNotice programSlug="cna" tuitionCents={220_000} />),
    );
    expect(text).toContain(CNA_DISCLOSURE);
  });

  it('quotes a $600-deposit weekly program\u2019s own terms: $600 deposit, weekly installments of $100', () => {
    const text = textOf(
      renderToStaticMarkup(
        <AutopayRequirementNotice
          programSlug="cosmetology-apprenticeship"
          tuitionCents={600_000}
        />,
      ),
    );
    expect(text).toContain(COSMETOLOGY_DISCLOSURE);
  });

  it('quotes a generic program\u2019s own terms from the shared installment source', () => {
    const text = textOf(
      renderToStaticMarkup(
        <AutopayRequirementNotice programSlug="medical-assistant" tuitionCents={500_000} />,
      ),
    );
    expect(text).toContain(GENERIC_DISCLOSURE);
  });

  it('falls back to the approved standard wording when the tuition is absent, never a blank or a guess', () => {
    const slugOnly = textOf(
      renderToStaticMarkup(<AutopayRequirementNotice programSlug="cna" />),
    );
    expect(slugOnly).toContain(OWNER_DISCLOSURE);
    const zeroTuition = textOf(
      renderToStaticMarkup(<AutopayRequirementNotice programSlug="cna" tuitionCents={0} />),
    );
    expect(zeroTuition).toContain(OWNER_DISCLOSURE);
  });

  it('renders the fee terms from the shared tuition late-fee policy, not a forked copy', () => {
    const text = textOf(renderToStaticMarkup(<AutopayRequirementNotice />));
    expect(text).toContain(
      `you have ${TUITION_LATE_FEE_POLICY.gracePeriodDays} calendar days after the due date`,
    );
    expect(text).toContain(
      `a late fee of $${TUITION_LATE_FEE_POLICY.lateFeeCents / 100} is charged once per missed payment`,
    );
  });

  it('is placed on the enroll page inside the self-pay branch, before the payment fieldsets', () => {
    const src = fs.readFileSync(
      path.resolve('apps/marketing/app/enroll/[programId]/page.tsx'),
      'utf-8',
    );
    const branchAt = src.indexOf("fundingPath === 'self_pay' ? (");
    const noticeAt = src.indexOf('<AutopayRequirementNotice');
    const paymentFormAt = src.indexOf('Who is the invoice for?');
    expect(branchAt).toBeGreaterThan(-1);
    expect(noticeAt).toBeGreaterThan(branchAt);
    expect(noticeAt).toBeLessThan(paymentFormAt);
  });

  it('is fed the enroll page\u2019s own program figures (the slug and tuition it charges from)', () => {
    const src = fs.readFileSync(
      path.resolve('apps/marketing/app/enroll/[programId]/page.tsx'),
      'utf-8',
    );
    const noticeAt = src.indexOf('<AutopayRequirementNotice');
    const noticeJsx = src.slice(noticeAt, src.indexOf('/>', noticeAt));
    expect(noticeJsx).toContain('programSlug={programSlug}');
    expect(noticeJsx).toContain('tuitionCents={tuitionCents}');
  });

  it('is shown in the application form only when the applicant selects self-pay', () => {
    const src = fs.readFileSync(
      path.resolve('apps/marketing/app/apply/student/StudentApplicationForm.tsx'),
      'utf-8',
    );
    const noticeAt = src.indexOf('<AutopayRequirementNotice');
    expect(noticeAt).toBeGreaterThan(-1);
    expect(src.slice(Math.max(0, noticeAt - 120), noticeAt)).toContain(
      "form.fundingSource === 'self_pay'",
    );
  });

  it('is fed the application form\u2019s selected program and its canonical tuition', () => {
    const src = fs.readFileSync(
      path.resolve('apps/marketing/app/apply/student/StudentApplicationForm.tsx'),
      'utf-8',
    );
    const noticeAt = src.indexOf('<AutopayRequirementNotice');
    const noticeJsx = src.slice(noticeAt, src.indexOf('/>', noticeAt));
    expect(noticeJsx).toContain('programSlug={form.program || undefined}');
    expect(noticeJsx).toContain('tuitionCents={selectedTuitionCents}');
    // The tuition is looked up from the canonical program options the server
    // passed in — the same published program rows the applicant picked from.
    expect(src).toContain(
      "programOptions?.find((option) => option.value === form.program)?.price",
    );
  });

  it('never appears on a funded path: agency funding resolves the requirement to not_required', () => {
    for (const funding_source of ['wioa', 'wrg', 'agency_funding', 'employer_paid', 'scholarship']) {
      const result = resolveLearnerBillingRequirement({
        role: 'student',
        enrollments: [
          {
            id: 'enrollment-funded',
            status: 'active',
            enrollment_state: 'active',
            funding_source,
            program_slug: 'medical-assistant',
            total_program_fee: 5_000,
            balance_remaining: 4_000,
            amount_paid: 1_000,
            amount_paid_cents: 100_000,
          },
        ],
      });
      expect(result.required).toBe(false);
      expect(result.status).toBe('not_required');
    }
  });
});

const selfPayEnrollment = {
  id: 'enrollment-1',
  status: 'active',
  enrollment_state: 'active',
  funding_source: 'self_pay',
  program_slug: 'medical-assistant',
  total_program_fee: 5_000,
  balance_remaining: 4_000,
  amount_paid: 1_000,
  amount_paid_cents: 100_000,
  programs: { title: 'Medical Assistant' },
};

describe('post-deposit required signing step (start flow panel)', () => {
  it('frames the release as the student\u2019s required next step once the deposit evidences the plan', () => {
    const requirement = resolveLearnerBillingRequirement({
      role: 'student',
      enrollments: [selfPayEnrollment],
      invoices: [
        {
          id: 'invoice-deposit',
          invoiceNumber: '1001',
          amountCents: 60_000,
          status: 'paid',
          dueDate: null,
          paymentUrl: null,
        },
      ],
    });
    expect(requirement.status).toBe('configuration_required');
    const text = textOf(renderToStaticMarkup(<MandatoryBillingSetup requirement={requirement} />));
    expect(text).toContain('Required before you start: automatic payment setup');
    expect(text).toContain('Your required next step is to sign the recurring-payment release');
    expect(text).not.toContain('our team will issue the release request');
  });

  it('presents the release upload as a required step with the documents link', () => {
    const requirement = resolveLearnerBillingRequirement({
      role: 'student',
      enrollments: [selfPayEnrollment],
      authorization: { id: 'auth-1', status: 'requested' },
    });
    expect(requirement.status).toBe('release_required');
    const html = renderToStaticMarkup(<MandatoryBillingSetup requirement={requirement} />);
    const text = textOf(html);
    expect(text).toContain(
      'Required before you start: upload the signed recurring-payment release.',
    );
    expect(html).toContain('/lms/documents#billing-authorization');
  });

  it('renders nothing for a funded learner', () => {
    const requirement = resolveLearnerBillingRequirement({
      role: 'student',
      enrollments: [{ ...selfPayEnrollment, funding_source: 'wioa' }],
    });
    expect(renderToStaticMarkup(<MandatoryBillingSetup requirement={requirement} />)).toBe('');
  });
});

function fakeDb(release: Record<string, unknown> | null, updates: Array<Record<string, unknown>>) {
  return {
    from(table: string) {
      if (table === 'billing_migration_authorizations') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: release, error: null }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'billing_schedules') {
        return {
          update: (payload: Record<string, unknown>) => {
            updates.push(payload);
            return { eq: async () => ({ error: null }) };
          },
        };
      }
      throw new Error(`Unexpected table in test: ${table}`);
    },
  };
}

const scheduleFixture = {
  id: 'schedule-1',
  customer_name: 'Test Student',
  customer_email: 'student@example.test',
  canonical_product_key: 'program-installments-program-1',
  product_name: 'Medical Assistant',
  amount_cents: 8423,
  cadence: 'weekly' as const,
  next_invoice_date: '2027-01-09',
  remaining_invoices: 47,
  fulfillment_type: 'tuition_payment',
  fulfillment_payload: {},
  provider_product_id: 'PROD-1',
  provider_plan_id: 'PLAN-1',
  provider_subscription_id: null,
  provider_status: 'not_configured',
  provider_approval_url: null,
};

describe('verified release provisions the schedule toward active autopay', () => {
  it('creates the PayPal subscription and moves the schedule to approval_pending', async () => {
    payPalCalls.requests.length = 0;
    const updates: Array<Record<string, unknown>> = [];
    const db = fakeDb(
      {
        id: 'auth-1',
        status: 'approved',
        document_path: 'signed-release.pdf',
        reviewed_by: 'admin-1',
        amount_cents: 8423,
        cadence: 'weekly',
        customer_email: 'student@example.test',
      },
      updates,
    );
    const { provisionPayPalSubscription } = await import(
      '@/lib/billing/providers/paypal-subscriptions'
    );
    const result = await provisionPayPalSubscription(db, scheduleFixture);
    expect(result).toEqual({
      subscriptionId: 'SUB-TEST-1',
      approvalUrl: 'https://www.paypal.com/approve?token=SUB-TEST-1',
      status: 'approval_pending',
    });
    expect(payPalCalls.requests.map((call) => call.path)).toEqual(['/v1/billing/subscriptions']);
    expect(updates).toContainEqual(
      expect.objectContaining({
        provider_subscription_id: 'SUB-TEST-1',
        provider_status: 'approval_pending',
      }),
    );
  });

  it('refuses to provision anything without a verified signed release', async () => {
    const updates: Array<Record<string, unknown>> = [];
    const db = fakeDb(null, updates);
    const { provisionPayPalSubscription } = await import(
      '@/lib/billing/providers/paypal-subscriptions'
    );
    await expect(provisionPayPalSubscription(db, scheduleFixture)).rejects.toThrow(
      /signed recurring-payment release/,
    );
    expect(updates).toEqual([]);
  });
});
