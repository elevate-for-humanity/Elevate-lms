import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  capture: vi.fn(),
  process: vi.fn(),
  inserts: [] as string[],
  session: {
    id: 'session-1',
    reference_id: 'tenant-offer:order-1',
    provider_session_id: 'ORDER-1',
    amount_cents: 9900,
    currency: 'USD',
    status: 'pending',
    provider_payment_id: null,
  },
}));

vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      const query: any = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: table === 'full_payment_checkout_sessions' ? state.session : null, error: null }),
        insert: async () => { state.inserts.push(table); return { error: null }; },
        upsert: async () => ({ error: null }),
        update: () => query,
        then: (resolve: (value: any) => unknown) => Promise.resolve({ error: null }).then(resolve),
      };
      return query;
    },
  }),
}));
vi.mock('@/lib/store/paypal-checkout', () => ({ capturePayPalStoreOrder: state.capture }));
vi.mock('@/lib/billing/handlers/process-billing-fulfillment', () => ({
  processBillingFulfillmentJobs: state.process,
}));

import { POST } from '@/apps/marketing/app/api/checkout/paypal/capture/route';

function request(body: Record<string, unknown>) {
  return new NextRequest('https://example.test/api/checkout/paypal/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('PayPal full-payment capture', () => {
  beforeEach(() => {
    state.inserts.length = 0;
    state.capture.mockReset();
    state.process.mockReset();
  });

  it('does not record or fulfill an order before PayPal confirms capture', async () => {
    state.capture.mockResolvedValue({ customId: 'tenant-offer:order-1', status: 'PENDING', captureId: null, amountCents: 9900, currency: 'USD' });
    const response = await POST(request({ referenceId: 'tenant-offer:order-1', paypalOrderId: 'ORDER-1' }));
    expect(response.status).toBe(409);
    expect(state.inserts).toEqual([]);
    expect(state.process).not.toHaveBeenCalled();
  });

  it('does not accept an invoice identifier as checkout completion', async () => {
    const response = await POST(request({ billingInvoiceId: 'invoice-1' }));
    expect(response.status).toBe(400);
    expect(state.capture).not.toHaveBeenCalled();
    expect(state.process).not.toHaveBeenCalled();
  });
});
