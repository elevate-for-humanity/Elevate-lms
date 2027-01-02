import { describe, expect, it, vi } from 'vitest';
import { assessTuitionLateFees, type LateFeeOps } from '@/lib/billing/late-fees';
import { LATE_FEE_ITEM_NAME } from '@/lib/billing/tuition-late-fee-policy';

/**
 * In-memory Supabase stub covering the query shapes late-fees and the
 * dunning ledger use, including the dedupe_key uniqueness the ledger
 * relies on for idempotency.
 */
function makeDb(tables: Record<string, any[]>) {
  const store = tables;
  function query(table: string) {
    const filters: Array<(row: any) => boolean> = [];
    let mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    let single = false;
    const api: any = {
      select: () => api,
      insert: (p: any) => { mode = 'insert'; payload = p; return api; },
      update: (p: any) => { mode = 'update'; payload = p; return api; },
      delete: () => { mode = 'delete'; return api; },
      eq: (col: string, val: any) => { filters.push((row) => row[col] === val); return api; },
      in: (col: string, vals: any[]) => { filters.push((row) => vals.includes(row[col])); return api; },
      gt: (col: string, val: any) => { filters.push((row) => row[col] != null && row[col] > val); return api; },
      not: () => api,
      order: () => api,
      limit: () => api,
      maybeSingle: () => { single = true; return api; },
      then: (resolve: any) => {
        const rows = (store[table] ??= []);
        if (mode === 'insert') {
          if (table === 'billing_dunning_events' && rows.some((r) => r.dedupe_key === payload.dedupe_key)) {
            return resolve({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } });
          }
          const row = { id: `row-${rows.length + 1}`, ...payload };
          rows.push(row);
          return resolve({ data: single ? row : [row], error: null });
        }
        const matched = rows.filter((row) => filters.every((f) => f(row)));
        if (mode === 'update') {
          for (const row of matched) Object.assign(row, payload);
          return resolve({ data: single ? (matched[0] ?? null) : matched, error: null });
        }
        if (mode === 'delete') {
          store[table] = rows.filter((row) => !matched.includes(row));
          return resolve({ data: null, error: null });
        }
        return resolve({ data: single ? (matched[0] ?? null) : matched, error: null });
      },
    };
    return api;
  }
  return { from: (table: string) => query(table), __store: store };
}

const NOW = new Date('2027-01-20T12:00:00Z');

function tuitionInvoice(overrides: Record<string, any> = {}) {
  return {
    provider: 'quickbooks',
    id: 'inv-1',
    billing_schedule_id: 'sched-1',
    customer_email: 'student@example.com',
    total_cents: 8423,
    status: 'open',
    due_at: '2027-01-09', // 11 days before NOW: grace (7) has passed
    payment_url: 'https://connect.intuit.com/pay/inv-1',
    fulfillment_type: 'tuition_payment',
    fulfillment_payload: { user_id: 'user-1' },
    provider_invoice_id: '1001',
    ...overrides,
  };
}

function qbInvoice(overrides: Record<string, any> = {}) {
  return {
    Id: '1001',
    SyncToken: '0',
    TotalAmt: 84.23,
    Balance: 84.23,
    DocNumber: 'EFH-TEST-1',
    BillEmail: { Address: 'student@example.com' },
    Line: [
      {
        Id: '1',
        DetailType: 'SalesItemLineDetail',
        Amount: 84.23,
        Description: 'Weekly installment',
        SalesItemLineDetail: { ItemRef: { value: '34', name: 'Elevate | program-installments-x' }, Qty: 1, UnitPrice: 84.23 },
      },
      { DetailType: 'SubTotalLineDetail', Amount: 84.23 },
    ],
    ...overrides,
  };
}

function makeOps(qb: any) {
  const ops: LateFeeOps & { calls: string[] } = {
    calls: [] as string[],
    async getInvoice() { ops.calls.push('get'); return qb; },
    async updateInvoice(invoice: any) {
      ops.calls.push('update');
      const feeLine = invoice.Line.find((l: any) => l.SalesItemLineDetail?.ItemRef?.name === LATE_FEE_ITEM_NAME);
      qb.Line = invoice.Line;
      qb.TotalAmt = 84.23 + (feeLine ? feeLine.Amount : 0);
      qb.SyncToken = '1';
      return qb;
    },
    async sendInvoice() { ops.calls.push('send'); },
    async ensureLateFeeItemId() { return '77'; },
  };
  return ops;
}

describe('assessTuitionLateFees', () => {
  it('adds one $50 fee line to the QuickBooks invoice, updates the ledger total, and sends the invoice', async () => {
    const db = makeDb({
      billing_invoices: [tuitionInvoice()],
      billing_schedules: [{ id: 'sched-1', fulfillment_payload: { user_id: 'user-1' } }],
      billing_dunning_events: [],
    });
    const qb = qbInvoice();
    const ops = makeOps(qb);
    const result = await assessTuitionLateFees(db, { now: NOW, ops, config: {} as any });
    expect(result).toMatchObject({ processed: 1, assessed: 1, sent: 1, failed: 0 });
    expect(ops.calls).toEqual(['get', 'update', 'send']);
    const row = db.__store.billing_invoices[0];
    expect(row.total_cents).toBe(8423 + 5000);
    expect(row.status).toBe('past_due');
    const feeLine = qb.Line.find((l: any) => l.SalesItemLineDetail?.ItemRef?.name === LATE_FEE_ITEM_NAME);
    expect(feeLine?.Amount).toBe(50);
    const event = db.__store.billing_dunning_events.find((e: any) => e.dedupe_key === 'late-fee:inv-1');
    expect(event?.stage).toBe('late_fee');
    expect(event?.status).toBe('sent');
  });

  it('is idempotent: a second sweep never charges the fee twice', async () => {
    const db = makeDb({
      billing_invoices: [tuitionInvoice()],
      billing_schedules: [{ id: 'sched-1', fulfillment_payload: { user_id: 'user-1' } }],
      billing_dunning_events: [],
    });
    const qb = qbInvoice();
    const ops = makeOps(qb);
    await assessTuitionLateFees(db, { now: NOW, ops, config: {} as any });
    const second = await assessTuitionLateFees(db, { now: NOW, ops, config: {} as any });
    expect(second.assessed).toBe(0);
    expect(second.skipped).toBe(1);
    expect(ops.calls.filter((c) => c === 'update')).toHaveLength(1);
    expect(db.__store.billing_invoices[0].total_cents).toBe(13423);
  });

  it('does not charge within the grace period, funded tuition, or settled invoices', async () => {
    const db = makeDb({
      billing_invoices: [
        tuitionInvoice({ id: 'inv-grace', provider_invoice_id: '1002', due_at: '2027-01-15' }),
        tuitionInvoice({
          id: 'inv-funded', provider_invoice_id: '1003', due_at: '2027-01-01',
          fulfillment_payload: { user_id: 'user-2', funding_source: 'wioa' },
        }),
      ],
      billing_schedules: [{ id: 'sched-1', fulfillment_payload: { user_id: 'user-1' } }],
      billing_dunning_events: [],
    });
    const ops = makeOps(qbInvoice());
    const result = await assessTuitionLateFees(db, { now: NOW, ops, config: {} as any });
    expect(result.assessed).toBe(0);
    expect(ops.calls).toHaveLength(0);
  });

  it('reconciles instead of re-charging when the fee line is already on the QuickBooks invoice', async () => {
    const db = makeDb({
      billing_invoices: [tuitionInvoice()],
      billing_schedules: [{ id: 'sched-1', fulfillment_payload: { user_id: 'user-1' } }],
      billing_dunning_events: [],
    });
    const qb = qbInvoice({
      TotalAmt: 134.23,
      Line: [
        {
          Id: '1', DetailType: 'SalesItemLineDetail', Amount: 84.23,
          SalesItemLineDetail: { ItemRef: { value: '34', name: 'Elevate | program-installments-x' }, Qty: 1, UnitPrice: 84.23 },
        },
        {
          Id: '2', DetailType: 'SalesItemLineDetail', Amount: 50,
          Description: 'Late fee — tuition payment not received within the 7-day grace period (tuition financing policy: $50 per missed payment).',
          SalesItemLineDetail: { ItemRef: { value: '77', name: LATE_FEE_ITEM_NAME }, Qty: 1, UnitPrice: 50 },
        },
      ],
    });
    const ops = makeOps(qb);
    const result = await assessTuitionLateFees(db, { now: NOW, ops, config: {} as any });
    expect(result.assessed).toBe(1);
    expect(ops.calls).not.toContain('update');
    expect(db.__store.billing_invoices[0].total_cents).toBe(13423);
  });

  it('never fees an invoice QuickBooks shows as settled', async () => {
    const db = makeDb({
      billing_invoices: [tuitionInvoice()],
      billing_schedules: [{ id: 'sched-1', fulfillment_payload: { user_id: 'user-1' } }],
      billing_dunning_events: [],
    });
    const ops = makeOps(qbInvoice({ Balance: 0 }));
    const result = await assessTuitionLateFees(db, { now: NOW, ops, config: {} as any });
    expect(result.assessed).toBe(0);
    expect(ops.calls).toEqual(['get']);
  });
});
