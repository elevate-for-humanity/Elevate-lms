import { beforeEach, describe, expect, it, vi } from 'vitest';

const paypal = vi.hoisted(() => ({ payPalRequest: vi.fn() }));
vi.mock('@/lib/integrations/paypal-client', () => ({
  payPalRequest: paypal.payPalRequest,
}));

import { createPayPalStoreOrder } from '@/lib/store/paypal-checkout';

beforeEach(() => {
  paypal.payPalRequest.mockReset();
  paypal.payPalRequest.mockResolvedValue({
    id: 'ORDER-1',
    links: [{ rel: 'payer-action', href: 'https://paypal.example/approve' }],
  });
});

describe('PayPal full-payment order', () => {
  it('sends the full amount and a stable idempotency key', async () => {
    const result = await createPayPalStoreOrder({
      storeOrderId: 'tenant-offer:order-1',
      totalCents: 9900,
      lines: [{ name: 'Community plan', quantity: 1, unitAmountCents: 9900 }],
      returnUrl: 'https://example.test/return',
      cancelUrl: 'https://example.test/cancel',
      idempotencyKey: 'tenant-offer-full-payment:order-1',
    });
    expect(result).toEqual({
      paypalOrderId: 'ORDER-1',
      approveUrl: 'https://paypal.example/approve',
    });
    const [, init, requestId] = paypal.payPalRequest.mock.calls[0];
    expect(requestId).toBe('tenant-offer-full-payment:order-1');
    const body = JSON.parse(init.body);
    expect(body.intent).toBe('CAPTURE');
    expect(body.purchase_units[0].amount.value).toBe('99.00');
    expect(body.purchase_units[0].custom_id).toBe('tenant-offer:order-1');
  });
});
