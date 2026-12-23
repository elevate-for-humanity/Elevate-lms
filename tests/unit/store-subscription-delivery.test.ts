import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { normalizeAddonCode } from '@/lib/platform/feature-catalog';
import { BASE_PLANS, ADD_ON_MARKETPLACE } from '@/lib/store/platform-pricing';
import { INDIVIDUAL_APP_CATALOG } from '@/lib/apps/individual-app-plans';

const state = vi.hoisted(() => ({
  invoices: [] as any[], schedules: [] as any[], deliveryReady: true, ownsBilling: true, hostRole: 'owner',
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'buyer', email: 'buyer@example.test', user_metadata: {} } } }) } }) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({
  from: (table: string) => {
    let codes: string[] = [];
    const result = table === 'subscription_plans' ? (state.deliveryReady ? { id: 'plan' } : null) : table === 'partner_users' ? [{ partner_id: 'partner', status: 'active', role: state.hostRole }]
      : table === 'partners' ? { id: 'partner', name: 'Shop', approval_status: 'approved' }
      : table === 'shops' ? { id: 'shop' }
      : table === 'host_shop_partnerships' ? { id: 'partnership' } : null;
    const q: any = { select: () => q, eq: () => q, in: (_key: string, values: string[]) => { codes = values; return q; },
      maybeSingle: async () => ({ data: result }),
      then: (resolve: any) => Promise.resolve({ data: table === 'saas_addon_catalog' ? (state.deliveryReady ? codes.map((code) => ({ code })) : []) : result }).then(resolve),
      upsert: async (row: any) => { state.schedules.push(row); return { error: null }; },
    }; return q;
  },
}) }));
vi.mock('@/lib/store/customer-billing', () => ({ storeBillingKeys: async () => state.ownsBilling ? ['organization:organization'] : ['user:buyer'] }));
vi.mock('@/lib/platform/resolve-tenant-for-user', () => ({ resolveTenantIdForUser: async () => 'tenant' }));
vi.mock('@/lib/platform/organization-features', () => ({ resolveBillingOrganizationId: async () => 'organization' }));
vi.mock('@/lib/billing/providers/quickbooks', () => ({ createQuickBooksBillingProvider: () => ({ createManualInvoice: async (input: any) => { state.invoices.push(input); return { paymentUrl: 'https://example.test/pay', providerInvoiceId: 'invoice' }; } }) }));
// Since PR #3420 the three checkout routes open a full-payment PayPal
// order through createFullPaymentOrder instead of issuing a QuickBooks
// invoice. Capture that call in the same shape the assertions below were
// written against (provider input: idempotencyKey, lines, and the
// fulfillment type + payload that must survive to delivery/renewal).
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
      return {
        checkoutUrl: 'https://example.test/pay',
        providerSessionId: 'session',
        totalCents: input.lines.reduce((sum: number, line: any) => sum + line.quantity * line.unitAmountCents, 0),
      };
    },
  };
});

function request(body: any) { return new NextRequest('https://example.test/checkout', { method: 'POST', body: JSON.stringify(body) }); }
function assertRenewalDelivery() {
  const invoice = state.invoices[0];
  expect(state.schedules).toHaveLength(0);
  expect(invoice.fulfillment.payload.amount_cents).toBe(invoice.lines.reduce((sum: number, line: any) => sum + line.quantity * line.unitAmountCents, 0));
  expect(invoice.fulfillment.payload.renewal_name).toBeTruthy();
}
beforeEach(() => { state.invoices.length = 0; state.schedules.length = 0; state.deliveryReady = true; state.ownsBilling = true; state.hostRole = 'owner'; });
describe('Store subscriptions preserve delivery on every renewal invoice', () => {
  for (const plan of Object.values(BASE_PLANS)) for (const interval of ['monthly', 'annual']) {
    it(`${plan.id} ${interval} delivers the same organization features after renewal`, async () => {
      const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
      expect((await POST(request({ planId: plan.id, interval, addonSlugs: [] }))).status).toBe(200);
      assertRenewalDelivery();
      expect(state.invoices[0].fulfillment.payload).toMatchObject({ organization_id: 'organization', tenant_id: 'tenant', billing_interval: interval, plan_id: plan.id });
    });
  }
  for (const addon of ADD_ON_MARKETPLACE.filter((row) => !row.hiddenFromMarketplace)) {
    const plan = Object.values(BASE_PLANS).find((row) => !addon.features.length || !addon.features.every((feature) => row.features.includes(feature)))!;
    for (const interval of ['monthly', 'annual']) it(`${addon.slug} ${interval} preserves the purchased add-on on renewal`, async () => {
      const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
      expect((await POST(request({ planId: plan.id, interval, addonSlugs: [addon.slug] }))).status).toBe(200);
      assertRenewalDelivery();
      expect(state.invoices[0].fulfillment.payload.addon_codes).toEqual([normalizeAddonCode(addon.slug)]);
    });
  }
  it('requires workspace billing authority before issuing an organization invoice', async () => {
    state.ownsBilling = false;
    const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
    expect((await POST(request({ planId: 'solo' }))).status).toBe(403);
    expect(state.invoices).toHaveLength(0);
  });
  it('does not request payment for a plan that cannot activate access', async () => {
    state.deliveryReady = false;
    const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
    expect((await POST(request({ planId: 'solo' }))).status).toBe(503);
    expect(state.invoices).toHaveLength(0); expect(state.schedules).toHaveLength(0);
  });
  // Course Builder is excluded here on purpose: it checks out through
  // /api/apps/course-builder/checkout (workspace-provisioning fulfillment),
  // covered by tests/unit/course-builder/standalone-checkout-route.test.ts.
  for (const app of Object.values(INDIVIDUAL_APP_CATALOG).filter((row) => row.slug !== 'course-builder')) for (const plan of app.plans) {
    it(`${app.slug} ${plan.id} preserves the purchased app and buyer`, async () => {
      const { POST } = await import('@/apps/marketing/app/api/apps/upgrade/route');
      expect((await POST(request({ appSlug: app.slug, plan: plan.id }))).status).toBe(200);
      assertRenewalDelivery();
      expect(state.invoices[0].fulfillment.payload).toMatchObject({ user_id: 'buyer', app_slug: app.slug, plan_id: plan.id });
    });
  }
  it('restricts host billing to active partner administrators', async () => {
    state.hostRole = 'supervisor';
    const { POST } = await import('@/apps/marketing/app/api/host-shop/subscription/checkout/route');
    expect((await POST(request({ tier: 'bronze' }))).status).toBe(409);
    expect(state.invoices).toHaveLength(0);
  });
  for (const tier of ['bronze', 'silver', 'gold', 'platinum']) {
    it(`${tier} host-shop renewal retains the authorized partnership`, async () => {
      const { POST } = await import('@/apps/marketing/app/api/host-shop/subscription/checkout/route');
      expect((await POST(request({ tier }))).status).toBe(200);
      assertRenewalDelivery();
      expect(state.invoices[0].fulfillment.payload).toMatchObject({ partnership_id: 'partnership', partner_id: 'partner', shop_id: 'shop', tier });
    });
  }
});

describe('checkout invoice configuration identity', () => {
  it.each([
    ['business', 'monthly', 5900, 1900],
    ['business', 'annual', 59000, 22800],
    ['professional', 'monthly', 9900, 1900],
    ['professional', 'annual', 99000, 22800],
  ] as const)('invoices %s plus PARIS at the %s catalog price', async (planId, interval, base, paris) => {
    const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
    const response = await POST(request({
      planId, interval, addonSlugs: ['paris-assistant', 'paris-assistant'],
      amount_cents: 1, priceMonthly: 1,
    }));
    expect(response.status).toBe(200);
    expect(state.invoices).toHaveLength(1);
    const invoice = state.invoices[0];
    expect(invoice.lines.map((line: { unitAmountCents: number }) => line.unitAmountCents))
      .toEqual([base, paris]);
    expect(invoice.fulfillment.payload.amount_cents).toBe(base + paris);
    expect(invoice.fulfillment.payload.addon_codes).toEqual(['paris-assistant']);
  });

  it('rejects a non-catalog plan before contacting the invoice provider', async () => {
    const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
    const response = await POST(request({ planId: 'constructor' }));
    expect(response.status).toBe(400);
    expect(state.invoices).toHaveLength(0);
  });

  it('blocks an assistant that is already included in the AI Business Team bundle', async () => {
    const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
    const response = await POST(request({ planId: 'solo', addonSlugs: ['ai-team', 'paris-assistant'] }));
    expect(response.status).toBe(400);
    expect(state.invoices).toHaveLength(0);
  });

  it('prices an annual bundle exactly once', async () => {
    const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
    const response = await POST(request({ planId: 'solo', interval: 'annual', addonSlugs: ['ai-team'] }));
    expect(response.status).toBe(200);
    expect(state.invoices[0].fulfillment.payload.amount_cents).toBe(123800);
    expect(state.invoices[0].lines).toHaveLength(2);
  });

  it('does not reuse an invoice when the purchased add-ons change', async () => {
    const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
    await POST(request({ planId: 'solo', addonSlugs: [] }));
    await POST(request({ planId: 'solo', addonSlugs: ['paris-assistant'] }));
    expect(state.invoices[0].idempotencyKey).not.toBe(state.invoices[1].idempotencyKey);
  });
  it('reuses the same invoice for an equivalent add-on selection in a different order', async () => {
    const { POST } = await import('@/apps/marketing/app/api/store/platform-checkout/route');
    await POST(request({ planId: 'solo', addonSlugs: ['paris-assistant', 'ellie-assistant'] }));
    await POST(request({ planId: 'solo', addonSlugs: ['ellie-assistant', 'paris-assistant'] }));
    expect(state.invoices[0].idempotencyKey).toBe(state.invoices[1].idempotencyKey);
  });
});
