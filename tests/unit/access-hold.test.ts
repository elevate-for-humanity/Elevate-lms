import { describe, expect, it } from 'vitest';
import { countOpenPastDueInvoices, getBillingHold, releaseBillingHoldIfSettled } from '@/lib/billing/access-hold';

/**
 * Minimal in-memory Supabase stub covering the query shapes access-hold
 * uses. Rows are plain objects; filters accumulate and apply at await.
 */
function makeDb(tables: Record<string, any[]>) {
  const store = tables;
  function query(table: string) {
    const filters: Array<(row: any) => boolean> = [];
    let mode: 'select' | 'update' = 'select';
    let patch: any = null;
    let single = false;
    const api: any = {
      select: () => api,
      update: (p: any) => {
        mode = 'update';
        patch = p;
        return api;
      },
      eq: (col: string, val: any) => {
        filters.push((row) => row[col] === val);
        return api;
      },
      in: (col: string, vals: any[]) => {
        filters.push((row) => vals.includes(row[col]));
        return api;
      },
      lt: (col: string, val: any) => {
        filters.push((row) => row[col] != null && row[col] < val);
        return api;
      },
      not: () => api,
      filter: (path: string, _op: string, val: any) => {
        // provider_payload->CustomerRef->>value
        filters.push((row) => row.provider_payload?.CustomerRef?.value === val);
        return api;
      },
      order: () => api,
      limit: () => api,
      maybeSingle: () => {
        single = true;
        return api;
      },
      then: (resolve: any) => {
        const rows = (store[table] ?? []).filter((row) => filters.every((f) => f(row)));
        if (mode === 'update') {
          for (const row of rows) Object.assign(row, patch);
          return resolve({ data: null, error: null });
        }
        return resolve({ data: single ? (rows[0] ?? null) : rows, error: null });
      },
    };
    return api;
  }
  return { from: (table: string) => query(table), __store: store };
}

const USER = 'user-1';

function heldTables() {
  return {
    barber_subscriptions: [] as any[],
    cosmetology_subscriptions: [
      { user_id: USER, payment_status: 'suspended', provider_subscription_id: null, created_at: '2026-09-01' },
    ],
    billing_schedules: [
      {
        id: 'sched-1',
        customer_external_key: `user:${USER}`,
        dunning_status: 'suspended',
        fulfillment_payload: { user_id: USER },
      },
    ],
    billing_invoices: [] as any[],
    profiles: [{ id: USER, status: 'suspended', suspended: true, is_active: false }],
  };
}

describe('getBillingHold', () => {
  it('sees cosmetology and schedule holds', async () => {
    const db = makeDb(heldTables());
    const hold = await getBillingHold(db, USER);
    expect(hold.held).toBe(true);
    expect(hold.sources).toEqual(['cosmetology_subscription', 'billing_schedule']);
  });

  it('is clear for a student with no hold records', async () => {
    const db = makeDb({
      barber_subscriptions: [],
      cosmetology_subscriptions: [
        { user_id: USER, payment_status: 'pending_payment_method', created_at: '2026-09-01' },
      ],
      billing_schedules: [],
      billing_invoices: [],
      profiles: [{ id: USER, status: 'active', suspended: false, is_active: true }],
    });
    const hold = await getBillingHold(db, USER);
    expect(hold.held).toBe(false);
  });
});

describe('releaseBillingHoldIfSettled', () => {
  it('does not release while a tracked past-due invoice is open', async () => {
    const tables = heldTables();
    tables.billing_invoices = [
      {
        id: 'inv-1',
        provider: 'quickbooks',
        customer_external_key: `user:${USER}`,
        status: 'open',
        due_at: '2026-12-28',
      },
    ];
    const db = makeDb(tables);
    await expect(countOpenPastDueInvoices(db, USER, '2027-01-01')).resolves.toBe(1);
    await expect(releaseBillingHoldIfSettled(db, USER)).resolves.toBe(false);
    expect(tables.cosmetology_subscriptions[0].payment_status).toBe('suspended');
  });

  it('does not release while QuickBooks still shows a past-due balance', async () => {
    const db = makeDb(heldTables());
    await expect(
      releaseBillingHoldIfSettled(db, USER, { quickBooksOpenPastDueCents: 8423 }),
    ).resolves.toBe(false);
  });

  it('releases every marker and reactivates the profile once settled', async () => {
    const tables = heldTables();
    const db = makeDb(tables);
    await expect(
      releaseBillingHoldIfSettled(db, USER, { quickBooksOpenPastDueCents: 0 }),
    ).resolves.toBe(true);
    expect(tables.cosmetology_subscriptions[0].payment_status).toBe('pending_payment_method');
    expect(tables.billing_schedules[0].dunning_status).toBe('none');
    expect(tables.profiles[0]).toMatchObject({ status: 'active', suspended: false, is_active: true });
    const hold = await getBillingHold(db, USER);
    expect(hold.held).toBe(false);
  });
});
