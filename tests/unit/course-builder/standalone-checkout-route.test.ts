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
vi.mock('@/lib/billing/providers/quickbooks', () => ({
  createQuickBooksBillingProvider: () => ({
    createManualInvoice: async (input: any) => {
      state.invoices.push(input);
      if (state.providerThrows) throw new Error('QuickBooks unavailable');
      return { paymentUrl: state.paymentUrl, providerInvoiceId: 'qb-invoice-1' };
    },
  }),
}));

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

  it('returns a clean 503 and writes no schedule when QuickBooks fails', async () => {
    state.providerThrows = true;
    const res = await POST(request({}));
    expect(res.status).toBe(503);
    expect(state.schedules).toHaveLength(0);
  });

  it('writes no billing schedule when the invoice has no Pay Now link', async () => {
    state.paymentUrl = null;
    const res = await POST(request({}));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.checkoutUrl).toBeUndefined();
    expect(state.invoices).toHaveLength(1);
    expect(state.schedules).toHaveLength(0);
  });

  it('creates the schedule only against the confirmed payment link', async () => {
    const res = await POST(request({}));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.checkoutUrl).toBe('https://example.test/pay');

    expect(state.invoices).toHaveLength(1);
    const invoice = state.invoices[0];
    expect(invoice.idempotencyKey).toMatch(new RegExp(`^course-builder:${buyer}:\\d{4}-\\d{2}$`));
    expect(invoice.fulfillment.type).toBe('course_builder_subscription');
    expect(invoice.fulfillment.payload).toMatchObject({
      user_id: buyer,
      plan_id: 'starter',
      amount_cents: 13000,
    });
    expect(invoice.lines[0].unitAmountCents).toBe(13000);

    expect(state.schedules).toHaveLength(1);
    const schedule = state.schedules[0];
    expect(schedule.fulfillment_type).toBe(invoice.fulfillment.type);
    expect(schedule.fulfillment_payload).toEqual(invoice.fulfillment.payload);
    expect(schedule.amount_cents).toBe(13000);
    expect(schedule.canonical_product_key).toBe('individual-app-course-builder');
    expect(schedule.cadence).toBe('monthly');
    expect(schedule.status).toBe('active');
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
