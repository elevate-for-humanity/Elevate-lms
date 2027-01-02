import { describe, expect, it } from 'vitest';
import { getStudentBalanceBreakdown, lateFeeCentsOnInvoice } from '@/lib/billing/student-balance';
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
});
