import { describe, expect, it } from 'vitest';
import { syncQuickBooksCustomerLedger } from '@/lib/billing/quickbooks-ledger-sync';

/** In-memory Supabase stub (same shapes as the late-fee suite). */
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
      not: () => api,
      order: () => api,
      limit: () => api,
      maybeSingle: () => { single = true; return api; },
      then: (resolve: any) => {
        const rows = (store[table] ??= []);
        if (mode === 'insert') {
          const row = { id: `row-${rows.length + 1}`, ...payload };
          rows.push(row);
          return resolve({ data: single ? row : [row], error: null });
        }
        const matched = rows.filter((row) => filters.every((f) => f(row)));
        if (mode === 'update') {
          for (const row of matched) Object.assign(row, payload);
          return resolve({ data: single ? (matched[0] ?? null) : matched, error: null });
        }
        return resolve({ data: single ? (matched[0] ?? null) : matched, error: null });
      },
    };
    return api;
  }
  return { from: (table: string) => query(table), __store: store };
}

const MAPPING = { quickBooksCustomerId: '25', userId: 'user-1', email: 'student@example.com' };

function qbInvoice(overrides: Record<string, any> = {}) {
  return {
    Id: '900',
    DocNumber: 'EFH-1',
    TxnDate: '2026-12-07',
    DueDate: '2026-12-07',
    TotalAmt: 84.23,
    Balance: 0,
    CustomerRef: { value: '25', name: 'A Student' },
    BillEmail: { Address: 'student@example.com' },
    LinkedTxn: [],
    MetaData: { CreateTime: '2026-12-07T10:00:00-08:00', LastUpdatedTime: '2026-12-09T10:00:00-08:00' },
    ...overrides,
  };
}

function fakeRequest(invoices: any[]) {
  return async (_db: any, _config: any, path: string) => {
    if (path.startsWith('query?')) return { QueryResponse: { Invoice: invoices } };
    throw new Error(`Unexpected QB path in test: ${path}`);
  };
}

describe('syncQuickBooksCustomerLedger', () => {
  it('imports an untracked paid QuickBooks invoice into the ledger (the Angel failure)', async () => {
    const db = makeDb({
      billing_invoices: [],
      billing_schedules: [{
        id: 'sched-1',
        customer_external_key: 'user:user-1',
        fulfillment_type: 'tuition_payment',
        fulfillment_payload: { user_id: 'user-1', program_slug: 'barber-apprenticeship' },
        created_at: '2026-11-17T00:00:00Z',
      }],
    });
    const counts = await syncQuickBooksCustomerLedger(db, {} as any, MAPPING, {
      request: fakeRequest([qbInvoice()]) as any,
      now: new Date('2027-01-02T12:00:00Z'),
    });
    expect(counts).toMatchObject({ imported: 1, updated: 0, failed: 0 });
    const row = db.__store.billing_invoices[0];
    expect(row.status).toBe('paid');
    expect(row.total_cents).toBe(8423);
    expect(row.customer_external_key).toBe('user:user-1');
    expect(row.billing_schedule_id).toBe('sched-1');
    expect(row.fulfillment_type).toBe('tuition_payment');
    expect(row.paid_at).toBe('2026-12-09T10:00:00-08:00');
    expect(row.provider_invoice_id).toBe('900');
  });

  it('corrects a tracked invoice the ledger still shows open after QuickBooks was paid', async () => {
    const db = makeDb({
      billing_invoices: [{
        id: 'led-1', provider: 'quickbooks', provider_invoice_id: '900',
        status: 'open', total_cents: 8423, paid_at: null, updated_at: '2026-12-07T00:00:00Z',
      }],
      billing_schedules: [],
    });
    const counts = await syncQuickBooksCustomerLedger(db, {} as any, MAPPING, {
      request: fakeRequest([qbInvoice()]) as any,
    });
    expect(counts).toMatchObject({ imported: 0, updated: 1 });
    expect(db.__store.billing_invoices[0].status).toBe('paid');
    expect(db.__store.billing_invoices[0].paid_at).toBeTruthy();
  });

  it('leaves an already-correct row untouched and imports voided invoices as void', async () => {
    const db = makeDb({
      billing_invoices: [{
        id: 'led-1', provider: 'quickbooks', provider_invoice_id: '900',
        status: 'paid', total_cents: 8423, paid_at: '2026-12-09T05:00:00.000Z', updated_at: '2026-12-09T00:00:00Z',
      }],
      billing_schedules: [],
    });
    const counts = await syncQuickBooksCustomerLedger(db, {} as any, MAPPING, {
      request: fakeRequest([
        qbInvoice(),
        qbInvoice({ Id: '901', DocNumber: 'EFH-2', Balance: 100, TotalAmt: 100, TxnStatus: 'Voided' }),
      ]) as any,
    });
    expect(counts).toMatchObject({ imported: 1, updated: 0, unchanged: 1 });
    const voided = db.__store.billing_invoices.find((r: any) => r.provider_invoice_id === '901');
    expect(voided.status).toBe('void');
    expect(db.__store.billing_invoices[0].paid_at).toBe('2026-12-09T05:00:00.000Z');
  });
});
