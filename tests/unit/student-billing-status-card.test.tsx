import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StudentBillingStatusCard } from '@/components/billing/StudentBalanceBreakdown';
import type { StudentBillingStatus } from '@/lib/billing/student-balance';

const angelStatus: StudentBillingStatus = {
  hasBillingAccount: true,
  breakdown: { invoices: [], pastDueCents: 0, lateFeeCents: 0, totalOwedCents: 0 },
  paidCents: 60000 + 5 * 8423,
  paidInvoiceCount: 6,
  plan: {
    scheduleId: 'sched-angel',
    amountCents: 8423,
    cadence: 'weekly',
    nextInvoiceDate: '2027-01-04',
    installmentsTotal: 52,
    installmentsRemaining: 47,
    installmentsPaid: 5,
    totalTuitionCents: 498000,
    remainingTuitionCents: 395885,
    autopay: 'awaiting_authorization',
  },
};

describe('student billing status card (dashboard)', () => {
  it('shows a paid-up student their paid total, zero past due, and the rest of the plan', () => {
    render(<StudentBillingStatusCard status={angelStatus} billingHref="/apprentice/billing" />);
    expect(screen.getByText("You're paid up")).toBeInTheDocument();
    expect(screen.getByText('$1021.15')).toBeInTheDocument();
    expect(screen.getByText('Past due')).toBeInTheDocument();
    expect(screen.getAllByText('$0.00')).toHaveLength(2);
    expect(screen.getByText('$3958.85')).toBeInTheDocument();
    expect(screen.getByText(/47 of 52 weekly payments of \$84\.23/)).toBeInTheDocument();
    expect(
      screen.getByText(new Date('2027-01-04T00:00:00Z').toLocaleDateString()),
    ).toBeInTheDocument();
    expect(screen.getByText(/Automatic payments are not on yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Billing & Payments/ })).toHaveAttribute(
      'href',
      '/apprentice/billing',
    );
  });

  it('renders the owed breakdown unchanged when an invoice is open', () => {
    const owed: StudentBillingStatus = {
      ...angelStatus,
      breakdown: {
        invoices: [
          {
            invoiceId: 'inv-9',
            invoiceNumber: 'EFH-9',
            dueAt: '2027-01-09',
            status: 'past_due',
            baseCents: 10000,
            lateFeeCents: 5000,
            totalCents: 15000,
            isPastDue: true,
            paymentUrl: null,
          },
        ],
        pastDueCents: 10000,
        lateFeeCents: 5000,
        totalOwedCents: 15000,
      },
    };
    render(<StudentBillingStatusCard status={owed} />);
    expect(screen.getByText('What you owe')).toBeInTheDocument();
    expect(screen.getAllByText('$150.00')).toHaveLength(2);
    expect(screen.queryByText("You're paid up")).not.toBeInTheDocument();
  });

  it('renders nothing for a learner with no billing account', () => {
    const none: StudentBillingStatus = {
      hasBillingAccount: false,
      breakdown: { invoices: [], pastDueCents: 0, lateFeeCents: 0, totalOwedCents: 0 },
      paidCents: 0,
      paidInvoiceCount: 0,
      plan: null,
    };
    const { container } = render(<StudentBillingStatusCard status={none} />);
    expect(container).toBeEmptyDOMElement();
  });
});
