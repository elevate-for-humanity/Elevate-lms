// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const buyer = '11111111-1111-4111-8111-111111111111';
const state = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; user_metadata: Record<string, unknown> },
  deliveryReady: true,
  paymentUrl: 'https://example.test/pay' as string | null,
  providerThrows: false,
  invoices: [] as any[],
  schedules: [] as any[],
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      const q: any = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({
          data:
            table === 'saas_addon_catalog' && state.deliveryReady
              ? { code: 'course-builder' }
              : null,
          error: null,
        }),
        upsert: async (row: any) => {
          state.schedules.push(row);
          return { error: null };
        },
      };
      return q;
    },
  }),
}));
// Since PR #3420 the route opens a full-payment PayPal order through
// createFullPaymentOrder. Capture that call in the shape the assertions
// below were written against; a missing approval link in the new flow is
// the provider throwing (createPayPalStoreOrder throws when PayPal
// returns no approval link), modeled here by paymentUrl = null.
vi.mock('@/lib/billing/full-payment-checkout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/billing/full-payment-checkout')>();
  return {
    ...actual,
    createFullPaymentOrder: async (input: any) => {
      state.invoices.push({
        idempotencyKey: input.idempotencyKey,
        lines: input.lines,
        fulfillment: { type: input.fulfillmentType, payload: input.fulfillmentPayload },
      });
      if (state.providerThrows) throw new Error('Payment provider unavailable');
      if (state.paymentUrl === null) throw new Error('PayPal did not return an approval link.');
      return {
        checkoutUrl: state.paymentUrl,
        providerSessionId: 'session',
        totalCents: input.lines.reduce((sum: number, line: any) => sum + line.quantity * line.unitAmountCents, 0),
      };
    },
  };
});

const { POST } = await import('@/apps/marketing/app/api/apps/course-builder/checkout/route');
const { POST: upgradePOST } = await import('@/apps/marketing/app/api/apps/upgrade/route');

function request(body: any) {
  return new NextRequest('https://example.test/api/apps/course-builder/checkout', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  state.user = { id: buyer, email: 'buyer@example.test', user_metadata: { full_name: 'Buyer Example' } };
  state.deliveryReady = true;
  state.paymentUrl = 'https://example.test/pay';
  state.providerThrows = false;
  state.invoices.length = 0;
  state.schedules.length = 0;
});

describe('standalone Course Builder checkout', () => {
  it('requires authentication before any provider or schedule work', async () => {
    state.user = null;
    const res = await POST(request({}));
    expect(res.status).toBe(401);
    expect(state.invoices).toHaveLength(0);
    expect(state.schedules).toHaveLength(0);
  });

  it('refuses payment when delivery cannot activate access', async () => {
    state.deliveryReady = false;
    const res = await POST(request({}));
    expect(res.status).toBe(503);
    expect(state.invoices).toHaveLength(0);
    expect(state.schedules).toHaveLength(0);
  });

  it('rejects a plan the standalone offer does not sell', async () => {
    const res = await POST(request({ plan: 'enterprise' }));
    expect(res.status).toBe(400);
    expect(state.invoices).toHaveLength(0);
    expect(state.schedules).toHaveLength(0);
  });

  it('returns a clean 503 and writes no schedule when the payment provider fails', async () => {
    state.providerThrows = true;
    const res = await POST(request({}));
    expect(res.status).toBe(503);
    expect(state.schedules).toHaveLength(0);
  });

  it('writes no billing schedule when the provider returns no approval link', async () => {
    state.paymentUrl = null;
    const res = await POST(request({}));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.checkoutUrl).toBeUndefined();
    expect(state.invoices).toHaveLength(1);
    expect(state.schedules).toHaveLength(0);
  });

  it('returns the initial payment link while renewal remains inactive until payment', async () => {
    const res = await POST(request({}));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.checkoutUrl).toBe('https://example.test/pay');

    expect(state.invoices).toHaveLength(1);
    const invoice = state.invoices[0];
    expect(invoice.idempotencyKey).toMatch(new RegExp(`^course-builder-full-payment:course-builder:${buyer}:starter:\\d{4}-\\d{2}$`));
    expect(invoice.fulfillment.type).toBe('course_builder_subscription');
    expect(invoice.fulfillment.payload).toMatchObject({
      user_id: buyer,
      plan_id: 'starter',
      amount_cents: 13000,
    });
    expect(invoice.lines[0].unitAmountCents).toBe(13000);

    expect(state.schedules).toHaveLength(0);
    expect(invoice.fulfillment.payload.renewal_name).toContain('Course Builder');
  });

  it('keeps the generic individual-app checkout from selling Course Builder', async () => {
    const res = await upgradePOST(
      new NextRequest('https://example.test/api/apps/upgrade', {
        method: 'POST',
        body: JSON.stringify({ appSlug: 'course-builder', plan: 'starter' }),
      }),
    );
    expect(res.status).toBe(400);
    expect(state.invoices).toHaveLength(0);
    expect(state.schedules).toHaveLength(0);
  });
});
