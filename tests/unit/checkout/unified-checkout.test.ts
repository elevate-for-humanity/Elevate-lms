import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/apps/marketing/app/api/checkout/route';
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
const attempt = '11111111-1111-4111-8111-111111111111';
const buyer = { buyerEmail: 'buyer@example.test', buyerName: 'Example Buyer' };
afterEach(() => vi.unstubAllGlobals());
import {
  CheckoutFlowSchema,
  checkoutResponseUrl,
  resolveCheckoutTarget,
} from '@/lib/checkout/unified-checkout';

describe('unified checkout routing', () => {
  it.each([
    [{ flow: 'program', slug: 'barber-apprenticeship' }, '/api/checkout/program'],
    [
      { flow: 'program_enrollment', program_id: '11111111-1111-4111-8111-111111111111' },
      '/api/programs/enroll/checkout',
    ],
    [
      { flow: 'program_plan', programId: '11111111-1111-4111-8111-111111111111' },
      '/api/programs/checkout',
    ],
    [{ flow: 'testing', examType: 'nha', examName: 'CCMA' }, '/api/testing/checkout'],
    [{ flow: 'store_cart', checkoutAttemptId: attempt }, '/api/store/cart-checkout'],
    [{ flow: 'platform_subscription', planId: 'growth' }, '/api/store/platform-checkout'],
    [{ flow: 'implementation_package', packageId: 'standalone-launch', checkoutAttemptId: attempt, ...buyer }, '/api/store/implementation-checkout'],
    [{ flow: 'donation', amount: 25 }, '/api/donate/create-checkout'],
  ] as const)('routes %o without changing its specialized workflow', (raw, endpoint) => {
    expect(resolveCheckoutTarget(CheckoutFlowSchema.parse(raw)).endpoint).toBe(endpoint);
  });

  it('normalizes both existing response shapes', () => {
    expect(checkoutResponseUrl({ url: 'https://checkout.example.com/a' })).toBe(
      'https://checkout.example.com/a',
    );
    expect(checkoutResponseUrl({ checkoutUrl: 'https://checkout.example.com/b' })).toBe(
      'https://checkout.example.com/b',
    );
    expect(checkoutResponseUrl({})).toBeNull();
  });

  it('rejects the eradicated host_shop_subscription flow at validation', () => {
    expect(CheckoutFlowSchema.safeParse({ flow: 'host_shop_subscription', tier: 'silver' }).success).toBe(false);
  });

  it('removes unrecognized client-controlled store prices', () => {
    const parsed = CheckoutFlowSchema.parse({
      flow: 'store_cart', checkoutAttemptId: attempt,
      items: [{ slug: 'course-one', quantity: 1 }],
      price: 1,
    });
    expect(parsed).not.toHaveProperty('price');
  });
});

describe('checkout gateway forwarding', () => {
  const address = { address: '12 Sample Way', city: 'Indianapolis', state: 'IN', zip_code: '46204' };
  const flows = [
    { flow: 'store_cart', endpoint: '/api/store/cart-checkout', payload: { checkoutAttemptId: attempt, items: [{ slug: 'workbook', quantity: 1 }], shippingAddress: address } },
    { flow: 'store_cart', endpoint: '/api/store/cart-checkout', payload: { checkoutAttemptId: attempt } },
    { flow: 'implementation_package', endpoint: '/api/store/implementation-checkout', payload: { checkoutAttemptId: attempt, packageId: 'standalone-launch', paymentChoice: 'deposit', ...buyer } },
    { flow: 'platform_subscription', endpoint: '/api/store/platform-checkout', payload: { planId: 'business', interval: 'annual', addonSlugs: ['course-builder'] } },
  ];

  it.each(flows)('preserves the $flow request while stripping prices and billing authority', async ({ flow, endpoint, payload }) => {
    const payment = { checkoutUrl: 'https://connect.intuit.com/portal/test' };
    const forward = vi.fn(async () => Response.json(payment));
    vi.stubGlobal('fetch', forward);
    const response = await POST(new NextRequest('https://www.example.test/api/checkout', {
      method: 'POST', headers: { cookie: 'example-session=fixture' },
      body: JSON.stringify({ flow, ...payload, user_id: 'unexpected', organization_id: 'unexpected', price: 1, amountCents: 1,
        ...(payload.items ? { items: [{ ...payload.items[0], price_cents: 1, product_id: 'unexpected' }] } : {}) }),
    }));
    expect(response.status).toBe(200);
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toBe('https://www.example.test' + endpoint);
    expect(JSON.parse(String(init?.body))).toEqual(payload);
    expect(new Headers(init?.headers).get('cookie')).toBe('example-session=fixture');
    expect(await response.json()).toMatchObject({ ...payment, flow });
  });
  it.each([
    { flow: 'store_cart' },
    { flow: 'store_cart', checkoutAttemptId: attempt, items: [] },
    { flow: 'store_cart', checkoutAttemptId: attempt, shippingAddress: { city: 'Indianapolis' } },
    { flow: 'implementation_package', packageId: 'standalone-launch', ...buyer },
    { flow: 'implementation_package', packageId: 'standalone-launch', checkoutAttemptId: attempt },
  ])('rejects incomplete checkout before contacting the provider', async (body) => {
    const forward = vi.fn();
    vi.stubGlobal('fetch', forward);
    const response = await POST(new NextRequest('https://www.example.test/api/checkout', { method: 'POST', body: JSON.stringify(body) }));
    expect(response.status).toBe(400);
    expect(forward).not.toHaveBeenCalled();
  });

  it('rejects the eradicated host_shop_subscription flow before contacting the provider', async () => {
    const forward = vi.fn();
    vi.stubGlobal('fetch', forward);
    const response = await POST(new NextRequest('https://www.example.test/api/checkout', {
      method: 'POST',
      body: JSON.stringify({ flow: 'host_shop_subscription', tier: 'silver', partnerId: attempt }),
    }));
    expect(response.status).toBe(400);
    expect(forward).not.toHaveBeenCalled();
  });
});
