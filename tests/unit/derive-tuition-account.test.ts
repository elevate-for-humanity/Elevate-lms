import { describe, expect, it } from 'vitest';
import {
  deriveTuitionSubscriptionRow,
  deriveWeeklyPaymentCents,
  mergeTuitionRow,
} from '@/lib/billing/derive-tuition-account';
import type { ApprenticeDashboardInvoice } from '@/lib/billing/apprentice-invoice-batch';

function invoice(partial: Partial<ApprenticeDashboardInvoice>): ApprenticeDashboardInvoice {
  return {
    id: 'inv',
    invoiceNumber: null,
    amountCents: 0,
    status: 'open',
    dueDate: null,
    paidAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    paymentUrl: null,
    descriptions: [],
    ...partial,
  };
}

describe('deriveTuitionSubscriptionRow', () => {
  it('reads Rebecca Sebree as paid in full from her enrollment + paid invoice', () => {
    const row = deriveTuitionSubscriptionRow({
      program: 'barber',
      enrollment: { total_program_fee: 4980, balance_remaining: 0, amount_paid: 4980 },
      invoices: [invoice({ amountCents: 498000, status: 'paid' })],
    });
    expect(row).not.toBeNull();
    expect(row!.fully_paid).toBe(true);
    expect(row!.payment_status).toBe('paid_in_full');
    expect(row!.full_tuition_amount).toBe(498000); // barber storage units are cents
    expect(row!.remaining_balance).toBe(0);
    expect(row!.setup_fee_paid).toBe(true);
    expect(row!.amount_paid_at_checkout).toBe(60000); // deposit portion
  });

  it('derives Angel Damian-Martinez plan terms from enrollment + invoices', () => {
    const row = deriveTuitionSubscriptionRow({
      program: 'barber',
      enrollment: { total_program_fee: 4980, balance_remaining: 4380, amount_paid: 600 },
      invoices: [
        invoice({ amountCents: 60000, status: 'paid', createdAt: '2026-11-20T00:00:00Z' }),
        invoice({ amountCents: 8423, status: 'open', createdAt: '2026-12-02T00:00:00Z' }),
        invoice({ amountCents: 8423, status: 'open', createdAt: '2026-12-07T00:00:00Z' }),
      ],
    });
    expect(row!.fully_paid).toBe(false);
    expect(row!.weekly_payment_cents).toBe(8423);
    expect(row!.remaining_balance).toBe(438000);
    expect(row!.setup_fee_paid).toBe(true);
    expect(row!.amount_paid_at_checkout).toBe(60000);
  });

  it('returns null when there is no account evidence at all', () => {
    expect(
      deriveTuitionSubscriptionRow({ program: 'barber', enrollment: null, invoices: [] }),
    ).toBeNull();
  });

  it('keeps cosmetology money in dollars', () => {
    const row = deriveTuitionSubscriptionRow({
      program: 'cosmetology',
      enrollment: { total_program_fee: 4980, balance_remaining: 4380, amount_paid: 600 },
      invoices: [],
    });
    expect(row!.full_tuition_amount).toBe(4980);
    expect(row!.remaining_balance).toBe(4380);
  });
});

describe('deriveWeeklyPaymentCents', () => {
  it('ignores the deposit-sized invoice', () => {
    expect(
      deriveWeeklyPaymentCents([invoice({ amountCents: 60000, status: 'paid' })]),
    ).toBeNull();
  });
});

describe('mergeTuitionRow', () => {
  it('fills Brylee Hughes null money columns from the derived row', () => {
    const sub = {
      payment_status: 'pending_payment_method',
      weekly_payment_cents: null,
      remaining_balance: null,
      full_tuition_amount: null,
      amount_paid_at_checkout: null,
      fully_paid: false,
      setup_fee_paid: false,
    };
    const derived = deriveTuitionSubscriptionRow({
      program: 'barber',
      enrollment: { total_program_fee: 4980, balance_remaining: 4380, amount_paid: 600 },
      invoices: [invoice({ amountCents: 60000, status: 'paid' })],
    });
    const merged = mergeTuitionRow(sub, derived);
    expect(merged.full_tuition_amount).toBe(498000);
    expect(merged.remaining_balance).toBe(438000);
    expect(merged.setup_fee_paid).toBe(true);
    expect(merged.amount_paid_at_checkout).toBe(60000);
  });
});
