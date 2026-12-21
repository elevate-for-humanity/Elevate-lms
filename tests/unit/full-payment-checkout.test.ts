import { beforeEach, describe, expect, it, vi } from 'vitest';

const paypal = vi.hoisted(() => ({
  createPayPalStoreOrder: vi.fn(),
}));

vi.mock('@/lib/store/paypal-checkout', () => ({
  createPayPalStoreOrder: paypal.createPayPalStoreOrder,
}));

import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
  fullPaymentTotalCents,
} from '@/lib/billing/full-payment-checkout';

beforeEach(() => {
  paypal.createPayPalStoreOrder.mockReset();
});

function checkoutDb() {
  const rows = new Map<string, any>();
  const db = {
    from: () => {
      const query: any = {
        select: () => query,
        eq: (key: string, value: string) => {
          query.conditions ||= {};
          query.conditions[key] = value;
          return query;
        },
        maybeSingle: async () => ({ data: rows.get(query.conditions?.reference_id) || null, error: null }),
        insert: async (row: any) => {
          rows.set(row.reference_id, { id: row.reference_id, ...row });
          return { error: null };
        },
        update: (patch: any) => {
          query.patch = patch;
          return query;
        },
        then: (resolve: (value: any) => unknown) => {
          const key = query.conditions?.reference_id;
          const current = rows.get(key);
          if (current && (!query.conditions?.status || current.status === query.conditions.status))
            rows.set(key, { ...current, ...query.patch });
          return Promise.resolve({ error: null }).then(resolve);
        },
      };
      return query;
    },
    rows,
  };
  return db;
}

describe('full-payment checkout contract', () => {
  it('rejects deposits, installments, and BNPL before any provider call', () => {
    expect(() => assertFullPaymentOnly({ paymentChoice: 'deposit' })).toThrow(FullPaymentRequiredError);
    expect(() => assertFullPaymentOnly({ payment_plan: 'installments' })).toThrow(FullPaymentRequiredError);
    expect(() => assertFullPaymentOnly({ payment_method: 'affirm' })).toThrow(FullPaymentRequiredError);
    expect(() => assertFullPaymentOnly({ paymentMethod: 'sezzle' })).toThrow(FullPaymentRequiredError);
    expect(() => assertFullPaymentOnly({ down_payment_cents: 60000 })).toThrow(FullPaymentRequiredError);
    expect(() => assertFullPaymentOnly({ paymentProvider: 'quickbooks' })).toThrow(FullPaymentRequiredError);
    expect(() => assertFullPaymentOnly({ invoice_id: 'invoice-1' })).toThrow(FullPaymentRequiredError);
    expect(() => assertFullPaymentOnly({ paymentChoice: 'full', payment_plan: 'full' })).not.toThrow();
  });

  it('requires a positive full amount and sums every line', () => {
    expect(fullPaymentTotalCents([{ quantity: 2, unitAmountCents: 2500 }])).toBe(5000);
    expect(() => fullPaymentTotalCents([{ quantity: 0, unitAmountCents: 2500 }])).toThrow();
  });

  it('creates one immediate PayPal order for the full amount', async () => {
    const db = checkoutDb();
    paypal.createPayPalStoreOrder.mockResolvedValue({
      paypalOrderId: 'PAYPAL-ORDER-1',
      approveUrl: 'https://paypal.example/approve',
    });
    const result = await createFullPaymentOrder({
      db,
      surface: 'tenant_offer',
      referenceId: 'tenant-offer:order-1',
      customerExternalKey: 'tenant-offer-buyer:buyer@example.test',
      customerEmail: 'buyer@example.test',
      fulfillmentType: 'tenant_offer',
      fulfillmentPayload: { tenant_order_id: 'order-1' },
      description: 'Community plan',
      lines: [{ name: 'Community plan', quantity: 1, unitAmountCents: 9900 }],
      returnUrl: 'https://example.test/return',
      cancelUrl: 'https://example.test/cancel',
      idempotencyKey: 'tenant-offer-full-payment:order-1',
    });
    expect(result).toEqual({
      checkoutUrl: 'https://paypal.example/approve',
      providerSessionId: 'PAYPAL-ORDER-1',
      totalCents: 9900,
    });
    expect(paypal.createPayPalStoreOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        storeOrderId: 'tenant-offer:order-1',
        totalCents: 9900,
        idempotencyKey: 'tenant-offer-full-payment:order-1',
      }),
    );
    expect(db.rows.get('tenant-offer:order-1')).toMatchObject({
      status: 'pending',
      provider_session_id: 'PAYPAL-ORDER-1',
      amount_cents: 9900,
    });
    expect(db.rows.get('tenant-offer:order-1').paid_at).toBeUndefined();
    const retry = await createFullPaymentOrder({
      db,
      surface: 'tenant_offer',
      referenceId: 'tenant-offer:order-1',
      customerExternalKey: 'tenant-offer-buyer:buyer@example.test',
      customerEmail: 'buyer@example.test',
      fulfillmentType: 'tenant_offer',
      fulfillmentPayload: { tenant_order_id: 'order-1' },
      description: 'Community plan',
      lines: [{ name: 'Community plan', quantity: 1, unitAmountCents: 9900 }],
      returnUrl: 'https://example.test/return',
      cancelUrl: 'https://example.test/cancel',
      idempotencyKey: 'tenant-offer-full-payment:order-1',
    });
    expect(retry.providerSessionId).toBe('PAYPAL-ORDER-1');
    expect(paypal.createPayPalStoreOrder).toHaveBeenCalledTimes(1);
  });
});
