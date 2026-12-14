// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/store/order-receipt', () => ({
  sendStoreOrderReceipt: vi.fn(async () => ({ sent: true })),
}));

import {
  recordCheckoutAttemptOutcome,
  recordCheckoutAttemptStart,
} from '@/lib/store/checkout-attempts';
import { recordStoreUsageEvent } from '@/lib/store/usage-tracking';
import { finalizePayPalStoreOrder } from '@/lib/store/finalize-paypal-store-order';
import { DEMO_USERS } from '@/lib/demo/context';

describe('demo persona identities', () => {
  it('binds every demo persona to an org-domain demo address, never a personal mailbox', () => {
    for (const user of Object.values(DEMO_USERS)) {
      expect(user.email).toMatch(/@elevateforhumanity\.org$/);
      expect(user.email).not.toMatch(/@gmail\.com$/);
    }
  });
});

// Chainable Supabase stub: terminal calls resolve through maybeSingle(),
// direct awaits resolve through the thenable.
function makeDb(handlers: Record<string, {
  maybeSingle?: () => unknown;
  result?: () => unknown;
  insert?: (values: unknown) => void;
  update?: (values: unknown) => void;
}>) {
  return {
    from(table: string) {
      const h = handlers[table] ?? {};
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        in: () => q,
        is: () => q,
        limit: () => q,
        delete: () => q,
        insert: (values: unknown) => { h.insert?.(values); return q; },
        update: (values: unknown) => { h.update?.(values); return q; },
        maybeSingle: async () => h.maybeSingle?.() ?? { data: null, error: null },
        then: (resolve: (value: unknown) => void) =>
          resolve(h.result?.() ?? { data: null, error: null }),
      };
      return q;
    },
  } as never;
}

describe('checkout attempt tracking', () => {
  it('records a started attempt and its terminal outcome', async () => {
    const inserted: unknown[] = [];
    const updated: unknown[] = [];
    const db = makeDb({
      store_checkout_attempts: {
        insert: (v) => inserted.push(v),
        update: (v) => updated.push(v),
        maybeSingle: () => ({ data: { id: 'attempt-row' }, error: null }),
        result: () => ({ data: null, error: null }),
      },
    });
    const id = await recordCheckoutAttemptStart(db, {
      surface: 'platform_plan',
      userId: 'user-1',
      selection: { planId: 'solo' },
    });
    expect(id).toBe('attempt-row');
    expect(inserted).toHaveLength(1);
    await recordCheckoutAttemptOutcome(db, id, 'failed', { failureReason: 'oauth_reauthorization_required' });
    expect(updated).toEqual([expect.objectContaining({ status: 'failed', failure_reason: 'oauth_reauthorization_required' })]);
  });

  it('never throws when the attempt ledger is unavailable', async () => {
    const db = makeDb({
      store_checkout_attempts: {
        maybeSingle: () => ({ data: null, error: { message: 'relation missing' } }),
        result: () => ({ data: null, error: { message: 'relation missing' } }),
      },
    });
    await expect(recordCheckoutAttemptStart(db, { surface: 'platform_plan' })).resolves.toBeNull();
    await expect(recordCheckoutAttemptOutcome(db, null, 'blocked', { failureReason: 'x' })).resolves.toBeUndefined();
  });
});

describe('usage tracking', () => {
  it('records an access event and reports failures without throwing', async () => {
    const ok = makeDb({ store_product_usage_events: { result: () => ({ data: null, error: null }) } });
    await expect(recordStoreUsageEvent(ok, {
      userId: 'user-1', productKey: 'solo', eventType: 'access', source: 'test',
    })).resolves.toBe(true);
    const bad = makeDb({ store_product_usage_events: { result: () => ({ data: null, error: { message: 'nope' } }) } });
    await expect(recordStoreUsageEvent(bad, {
      userId: 'user-1', productKey: 'solo', eventType: 'access', source: 'test',
    })).resolves.toBe(false);
  });
});

const capture = {
  customId: 'order-1',
  paypalOrderId: 'PP-1',
  captureId: 'CAP-1',
  status: 'COMPLETED',
  currency: 'USD',
  amountCents: 9000,
} as never;

const item = {
  product_id: 'prod-1', slug: 'hvac-workbook', name: 'Workbook',
  unit_price_cents: 9000, quantity: 1, type: 'digital_workbook',
  requires_shipping: false, track_inventory: false,
};

function payPalDb(orderStatus: string, grantError: { message: string } | null, counters: { grants: number }) {
  return makeDb({
    store_orders: {
      maybeSingle: () => ({
        data: {
          id: 'order-1', user_id: 'user-1', status: orderStatus, total_cents: 9000,
          items: [item], billing_provider: 'paypal', provider_session_id: 'PP-1',
          provider_payment_id: orderStatus === 'paid' ? 'CAP-1' : null,
        },
        error: null,
      }),
      result: () => ({ data: null, error: null }),
    },
    user_entitlements: {
      maybeSingle: () => ({ data: null, error: null }),
      insert: () => { counters.grants += 1; },
      result: () => ({ data: null, error: grantError }),
    },
    store_product_usage_events: { result: () => ({ data: null, error: null }) },
    cart_items: { result: () => ({ data: null, error: null }) },
    products: { maybeSingle: () => ({ data: null, error: null }) },
  });
}

describe('PayPal finalize entitlements', () => {
  it('does not report success when the entitlement grant fails', async () => {
    const counters = { grants: 0 };
    const result = await finalizePayPalStoreOrder(payPalDb('pending', { message: 'db down' }, counters), capture);
    expect(counters.grants).toBe(1);
    expect(result.success).toBe(false);
    expect(result.error).toContain('access could not be granted');
  });

  it('re-runs the idempotent grant when an already-paid order is retried', async () => {
    const counters = { grants: 0 };
    const result = await finalizePayPalStoreOrder(payPalDb('paid', null, counters), capture);
    expect(result.success).toBe(true);
    expect(result.alreadyFinalized).toBe(true);
    expect(counters.grants).toBe(1);
  });

  it('reports failure on the already-paid retry when the grant still fails', async () => {
    const counters = { grants: 0 };
    const result = await finalizePayPalStoreOrder(payPalDb('paid', { message: 'db down' }, counters), capture);
    expect(result.success).toBe(false);
    expect(result.error).toContain('access could not be granted');
  });
});
