import { describe, expect, it } from 'vitest';
import {
  getStudentBalanceBreakdown,
  getStudentBillingStatus,
  lateFeeCentsOnInvoice,
} from '@/lib/billing/student-balance';
import { LATE_FEE_ITEM_NAME, LATE_FEE_LINE_DESCRIPTION } from '@/lib/billing/tuition-late-fee-policy';

function makeDb(tables: Record<string, any[]>) {
  const store = tables;
  function query(table: string) {
    const filters: Array<(row: any) => boolean> = [];
    const api: any = {
      select: () => api,
      eq: (col: string, val: any) => { filters.push((r) => r[col] === val); return api; },
      in: (col: string, vals: any[]) => { filters.push((r) => vals.includes(r[col])); return api; },
      order: () => api,
      then: (resolve: any) => {
        const matched = (store[table] ?? []).filter((r) => filters.every((f) => f(r)));
        return resolve({ data: matched, error: null });
      },
    };
    return api;
  }
  return { from: (t: string) => query(t) };
}

const feePayload = {
  Line: [
    { DetailType: 'SalesItemLineDetail', Amount: 84.23, SalesItemLineDetail: { ItemRef: { value: '34', name: 'Elevate | program-installments-x' } } },
    { DetailType: 'SalesItemLineDetail', Amount: 50, Description: LATE_FEE_LINE_DESCRIPTION, SalesItemLineDetail: { ItemRef: { value: '77', name: LATE_FEE_ITEM_NAME } } },
  ],
};

describe('student balance breakdown', () => {
  it('reads the late fee off the invoice lines and splits base from fee', () => {
    expect(lateFeeCentsOnInvoice(feePayload)).toBe(5000);
    expect(lateFeeCentsOnInvoice(null)).toBe(0);
    expect(lateFeeCentsOnInvoice({ Line: [] })).toBe(0);
  });

  it('totals past due, late fees, and total owed across open invoices', async () => {
    const db = makeDb({
      billing_schedules: [{ id: 'sched-1', customer_external_key: 'user:user-1' }],
      billing_invoices: [
        { id: 'inv-1', invoice_number: 'EFH-1', due_at: '2027-01-09', status: 'past_due', total_cents: 13423, payment_url: 'https://pay/1', provider_payload: feePayload, customer_external_key: 'user:user-1', billing_schedule_id: 'sched-1' },
        { id: 'inv-2', invoice_number: 'EFH-2', due_at: '2027-02-09', status: 'open', total_cents: 8423, payment_url: 'https://pay/2', provider_payload: { Line: [] }, customer_external_key: 'user:user-1', billing_schedule_id: 'sched-1' },
        { id: 'inv-3', invoice_number: 'EFH-3', due_at: '2026-12-01', status: 'paid', total_cents: 8423, payment_url: null, provider_payload: { Line: [] }, customer_external_key: 'user:user-1', billing_schedule_id: 'sched-1' },
      ],
    });
    const b = await getStudentBalanceBreakdown(db, 'user-1', '2027-01-20');
    expect(b.invoices).toHaveLength(2);
    expect(b.invoices[0]).toMatchObject({ baseCents: 8423, lateFeeCents: 5000, totalCents: 13423, isPastDue: true });
    expect(b.pastDueCents).toBe(8423);
    expect(b.lateFeeCents).toBe(5000);
    expect(b.totalOwedCents).toBe(13423 + 8423);
  });

  it('never counts an unissued failed draft as owed, but counts a failed issued invoice', async () => {
    // Danielle-shaped history: weekly QuickBooks drafts that failed before
    // issuance (no provider invoice id) never billed anyone; the one issued
    // invoice whose payment failed is a real debt.
    const row = (id: string, status: string, providerInvoiceId: string | null, due: string) => ({
      id,
      invoice_number: null,
      due_at: due,
      status,
      total_cents: 10000,
      payment_url: null,
      provider_payload: { Line: [] },
      provider: 'quickbooks',
      provider_invoice_id: providerInvoiceId,
      customer_external_key: 'user:user-3',
      billing_schedule_id: 'sched-3',
    });
    const db = makeDb({
      billing_schedules: [{ id: 'sched-3', customer_external_key: 'user:user-3' }],
      billing_invoices: [
        row('draft-1', 'failed', null, '2026-09-30'),
        row('draft-2', 'failed', null, '2026-10-05'),
        row('issued-failed', 'failed', 'qb-881', '2026-11-16'),
        row('paid-1', 'paid', 'qb-900', '2026-11-23'),
      ],
    });
    const b = await getStudentBalanceBreakdown(db, 'user-3', '2027-01-02');
    expect(b.invoices.map((invoice) => invoice.invoiceId)).toEqual(['issued-failed']);
    expect(b.totalOwedCents).toBe(10000);
    expect(b.pastDueCents).toBe(10000);
  });
});

describe('student billing status (dashboard)', () => {
  it('shows a reconciled self-pay student as paid up, with the rest of the plan', async () => {
    // Angel-shaped records: $600 deposit + five $84.23 weekly invoices, all
    // paid after the QuickBooks reconciliation; 47 of 52 installments left.
    const weekly = (id: string, due: string) => ({
      id,
      invoice_number: `EFH-${id}`,
      due_at: due,
      status: 'paid',
      total_cents: 8423,
      payment_url: null,
      provider_payload: { Line: [] },
      customer_external_key: 'user:angel',
      billing_schedule_id: 'sched-angel',
    });
    const db = makeDb({
      billing_schedules: [
        {
          id: 'sched-angel',
          customer_external_key: 'user:angel',
          amount_cents: 8423,
          cadence: 'weekly',
          next_invoice_date: '2027-01-04',
          remaining_invoices: 47,
          status: 'paused',
          collection_mode: 'automatic',
          provider_status: 'not_configured',
          provider_subscription_id: null,
          fulfillment_payload: {
            installment_count: 52,
            total_tuition_cents: 498000,
            remaining_tuition_cents: 395885,
          },
          updated_at: '2027-01-02T10:54:44Z',
        },
      ],
      billing_invoices: [
        {
          id: 'inv-deposit',
          invoice_number: null,
          due_at: '2026-11-17',
          status: 'paid',
          total_cents: 60000,
          payment_url: null,
          provider_payload: { Line: [] },
          customer_external_key: 'user:angel',
          billing_schedule_id: null,
        },
        weekly('w1', '2026-12-02'),
        weekly('w2', '2026-12-07'),
        weekly('w3', '2026-12-14'),
        weekly('w4', '2026-12-21'),
        weekly('w5', '2026-12-28'),
      ],
    });
    const status = await getStudentBillingStatus(db, 'angel', '2027-01-02');
    expect(status.hasBillingAccount).toBe(true);
    expect(status.breakdown.invoices).toHaveLength(0);
    expect(status.breakdown.pastDueCents).toBe(0);
    expect(status.breakdown.lateFeeCents).toBe(0);
    expect(status.breakdown.totalOwedCents).toBe(0);
    expect(status.paidCents).toBe(60000 + 5 * 8423);
    expect(status.paidInvoiceCount).toBe(6);
    expect(status.plan).toMatchObject({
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
    });
  });

  it('keeps the owed figures identical to the breakdown when an invoice is open', async () => {
    const db = makeDb({
      billing_schedules: [
        {
          id: 'sched-2',
          customer_external_key: 'user:user-2',
          amount_cents: 10000,
          cadence: 'weekly',
          next_invoice_date: '2027-01-25',
          remaining_invoices: 49,
          status: 'paused',
          collection_mode: 'manual_invoice',
          provider_status: 'not_configured',
          provider_subscription_id: null,
          fulfillment_payload: {},
          updated_at: '2027-01-01T00:00:00Z',
        },
      ],
      billing_invoices: [
        { id: 'inv-9', invoice_number: 'EFH-9', due_at: '2027-01-09', status: 'past_due', total_cents: 15000, payment_url: null, provider_payload: feePayload, customer_external_key: 'user:user-2', billing_schedule_id: 'sched-2' },
      ],
    });
    const status = await getStudentBillingStatus(db, 'user-2', '2027-01-20');
    const breakdown = await getStudentBalanceBreakdown(db, 'user-2', '2027-01-20');
    expect(status.breakdown).toEqual(breakdown);
    expect(status.breakdown.pastDueCents).toBe(10000);
    expect(status.breakdown.lateFeeCents).toBe(5000);
    expect(status.plan?.autopay).toBe('manual');
  });

  it('reports no billing account for a learner with no schedule and no invoices', async () => {
    const db = makeDb({ billing_schedules: [], billing_invoices: [] });
    const status = await getStudentBillingStatus(db, 'user-none', '2027-01-02');
    expect(status.hasBillingAccount).toBe(false);
    expect(status.plan).toBeNull();
    expect(status.paidCents).toBe(0);
  });
});
