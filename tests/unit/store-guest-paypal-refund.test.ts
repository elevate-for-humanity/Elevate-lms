import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('@/lib/store/order-receipt', () => ({
  sendStoreOrderReceipt: async () => ({ sent: true }),
}));
const refundCapture = vi.hoisted(() => vi.fn(async () => ({ providerRefundId: 'REFUND-1', status: 'COMPLETED' })));
vi.mock('@/lib/store/paypal-checkout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/store/paypal-checkout')>();
  return { ...actual, refundPayPalCapture: refundCapture };
});

import { centsToPayPalValue, payPalValueToCents, summarizePayPalOrder, isPayPalDecline } from '@/lib/store/paypal-checkout';
import { finalizePayPalStoreOrder } from '@/lib/store/finalize-paypal-store-order';
import { requestStoreRefund, approveStoreRefund } from '@/lib/store/store-refund';

/** Minimal in-memory Supabase-shaped fake: eq/in/is filters, update/insert. */
function fakeDb(tables: Record<string, any[]>) {
  return {
    from(table: string) {
      const rows = tables[table] ?? (tables[table] = []);
      let op: 'select' | 'update' | 'insert' | 'delete' = 'select';
      let patch: any = null;
      const filters: Array<(row: any) => boolean> = [];
      const matching = () => rows.filter((row) => filters.every((f) => f(row)));
      const run = () => {
        if (op === 'update') { const hit = matching(); hit.forEach((row) => Object.assign(row, patch)); return hit; }
        if (op === 'delete') { const hit = matching(); tables[table] = rows.filter((row) => !hit.includes(row)); return hit; }
        return matching();
      };
      const q: any = {
        select: () => q,
        order: () => q,
        limit: () => q,
        eq: (col: string, val: any) => { filters.push((row) => row[col] === val); return q; },
        in: (col: string, vals: any[]) => { filters.push((row) => vals.includes(row[col])); return q; },
        is: (col: string, val: any) => { filters.push((row) => (row[col] ?? null) === val); return q; },
        update: (values: any) => { op = 'update'; patch = values; return q; },
        insert: (values: any) => { op = 'insert'; const row = { id: values.id || `row-${rows.length + 1}`, ...values }; rows.push(row); q.inserted = row; return q; },
        delete: () => { op = 'delete'; return q; },
        maybeSingle: async () => ({ data: op === 'insert' ? q.inserted : run()[0] ?? null, error: null }),
        single: async () => ({ data: op === 'insert' ? q.inserted : run()[0] ?? null, error: null }),
        then: (resolve: any) => Promise.resolve({ data: op === 'insert' ? [q.inserted] : run(), error: null }).then(resolve),
      };
      return q;
    },
  } as any;
}

const orderRow = (overrides: any = {}) => ({
  id: 'order-1', user_id: null, guest_email: 'guest@example.test', status: 'pending',
  total_cents: 9000, billing_provider: 'paypal', provider_session_id: 'PP-ORDER-1',
  provider_payment_id: null, confirmation_token: 'tok-1',
  items: [{ product_id: 'p1', slug: 'workbook', name: 'Workbook', unit_price_cents: 9000, quantity: 1, type: 'digital', requires_shipping: false, track_inventory: false }],
  ...overrides,
});

beforeEach(() => { refundCapture.mockClear(); });

it('converts PayPal amounts exactly and summarizes captures', () => {
  expect(centsToPayPalValue(9000)).toBe('90.00');
  expect(payPalValueToCents('90.00')).toBe(9000);
  expect(payPalValueToCents('nope')).toBeNull();
  const summary = summarizePayPalOrder({
    id: 'PP-1', status: 'COMPLETED',
    purchase_units: [{ custom_id: 'order-1', payments: { captures: [{ id: 'CAP-1', status: 'COMPLETED', amount: { value: '90.00', currency_code: 'USD' } }] } }],
  } as any);
  expect(summary).toMatchObject({ captureId: 'CAP-1', amountCents: 9000, customId: 'order-1' });
  expect(isPayPalDecline(new Error('INSTRUMENT_DECLINED'))).toBe(true);
  expect(isPayPalDecline(new Error('timeout'))).toBe(false);
});

it('finalizes a guest PayPal capture: paid once, no account needed', async () => {
  const tables = { store_orders: [orderRow()], user_entitlements: [], cart_items: [], products: [] };
  const db = fakeDb(tables);
  const capture = { paypalOrderId: 'PP-ORDER-1', captureId: 'CAP-1', status: 'COMPLETED', amountCents: 9000, currency: 'USD', customId: 'order-1', payerEmail: 'guest@example.test' };
  expect(await finalizePayPalStoreOrder(db, capture)).toMatchObject({ success: true, orderId: 'order-1' });
  expect(tables.store_orders[0]).toMatchObject({ status: 'paid', provider_payment_id: 'CAP-1' });
  expect(await finalizePayPalStoreOrder(db, capture)).toMatchObject({ success: true, alreadyFinalized: true });
});

it('declined capture records failure and fulfills nothing', async () => {
  const tables = { store_orders: [orderRow()], user_entitlements: [], cart_items: [], products: [] };
  const result = await finalizePayPalStoreOrder(fakeDb(tables), {
    paypalOrderId: 'PP-ORDER-1', captureId: null, status: 'DECLINED', amountCents: 9000, currency: 'USD', customId: 'order-1', payerEmail: null,
  });
  expect(result).toMatchObject({ success: false, declined: true });
  expect(tables.store_orders[0].status).toBe('failed');
  expect(tables.store_orders[0].payment_failure_reason).toContain('declined');
  expect(tables.user_entitlements).toHaveLength(0);
});

it('amount mismatch never settles the order', async () => {
  const tables = { store_orders: [orderRow()], user_entitlements: [], cart_items: [], products: [] };
  const result = await finalizePayPalStoreOrder(fakeDb(tables), {
    paypalOrderId: 'PP-ORDER-1', captureId: 'CAP-2', status: 'COMPLETED', amountCents: 100, currency: 'USD', customId: 'order-1', payerEmail: null,
  });
  expect(result.success).toBe(false);
  expect(tables.store_orders[0].status).toBe('pending');
});

it('guest refund request needs the confirmation token; approval refunds via PayPal and records it', async () => {
  const tables = {
    store_orders: [orderRow({ status: 'paid', provider_payment_id: 'CAP-1' })],
    refunds: [] as any[],
  };
  const db = fakeDb(tables);
  expect(await requestStoreRefund(db, { orderId: 'order-1', token: 'wrong', reason: 'Changed my mind' }))
    .toMatchObject({ ok: false, status: 404 });
  const requested = await requestStoreRefund(db, { orderId: 'order-1', token: 'tok-1', reason: 'Changed my mind' });
  expect(requested).toMatchObject({ ok: true, amountCents: 9000, status: 'requested' });
  expect(tables.refunds[0]).toMatchObject({ store_order_id: 'order-1', student_record_id: null, provider: 'paypal' });

  const approved = await approveStoreRefund(db, { refundId: (requested as any).refundId, adminUserId: 'admin-1' });
  expect(approved).toMatchObject({ ok: true, status: 'completed', providerRefundId: 'REFUND-1' });
  expect(refundCapture).toHaveBeenCalledWith(expect.objectContaining({ captureId: 'CAP-1', amountCents: 9000 }));
  expect(tables.refunds[0]).toMatchObject({ status: 'completed', provider_refund_id: 'REFUND-1', processed_by: 'admin-1' });
  expect(tables.store_orders[0].status).toBe('refunded');
});

it('provider refund failure is recorded, never reported as refunded', async () => {
  refundCapture.mockRejectedValueOnce(new Error('capture already refunded'));
  const tables = {
    store_orders: [orderRow({ status: 'paid', provider_payment_id: 'CAP-1' })],
    refunds: [{ id: 'refund-9', store_order_id: 'order-1', amount_cents: 9000, status: 'requested', provider: 'paypal' }],
  };
  const result = await approveStoreRefund(fakeDb(tables), { refundId: 'refund-9', adminUserId: 'admin-1' });
  expect(result).toMatchObject({ ok: false, status: 502 });
  expect(tables.refunds[0].status).toBe('approved_provider_failed');
  expect(tables.store_orders[0].status).toBe('paid');
});
