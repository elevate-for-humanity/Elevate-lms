// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// --- Shared hoisted mocks -------------------------------------------------
const h = vi.hoisted(() => ({
  invoice: vi.fn(),
  verifiedUser: vi.fn(),
  billingKeys: vi.fn(),
  tenantId: vi.fn(),
  orgId: vi.fn(),
  browserUser: vi.fn(),
  browserCreateClient: vi.fn(),
}));

vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }));
vi.mock('@/lib/billing/providers/quickbooks', () => ({
  createQuickBooksBillingProvider: () => ({ createManualInvoice: h.invoice }),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock('@/lib/supabase/client', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/supabase/client')>();
  return { ...original, createClient: h.browserCreateClient, createBrowserClient: h.browserCreateClient };
});
vi.mock('@/lib/auth/resolve-session', () => ({ getVerifiedUser: h.verifiedUser }));
vi.mock('@/lib/platform/resolve-tenant-for-user', () => ({
  resolveTenantIdForUser: h.tenantId,
}));
vi.mock('@/lib/platform/organization-features', () => ({
  resolveBillingOrganizationId: h.orgId,
}));
vi.mock('@/lib/store/customer-billing', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/store/customer-billing')>();
  return { ...original, storeBillingKeys: h.billingKeys };
});

// Admin client whose chainable queries resolve per-table canned rows.
const adminTables: Record<string, { data: unknown; error: null }> = {
  subscription_plans: { data: { id: 'plan-row' }, error: null },
  saas_addon_catalog: { data: [], error: null },
  organization_subscriptions: { data: null, error: null },
  implementation_orders: { data: null, error: null },
  billing_invoices: { data: null, error: null },
};
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: () => ({
    from(table: string) {
      let pendingInsert: unknown = null;
      let pendingUpdate: unknown = null;
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        in: () => q,
        is: () => q,
        insert: (values: unknown) => { pendingInsert = values; return q; },
        update: (values: unknown) => { pendingUpdate = values; return q; },
        maybeSingle: async () => {
          if (pendingInsert && table === 'implementation_orders') {
            return {
              data: {
                id: 'order-1',
                package_id: (pendingInsert as { package_id: string }).package_id,
                payment_choice: (pendingInsert as { payment_choice: string }).payment_choice,
                customer_email: (pendingInsert as { customer_email: string }).customer_email,
                status: 'pending',
                checkout_amount_cents: (pendingInsert as { checkout_amount_cents: number }).checkout_amount_cents,
                package_total_cents: (pendingInsert as { package_total_cents: number }).package_total_cents,
              },
              error: null,
            };
          }
          if (pendingUpdate) return { data: { id: 'order-1' }, error: null };
          return adminTables[table] ?? { data: null, error: null };
        },
        single: async () => adminTables[table] ?? { data: null, error: null },
      };
      return q;
    },
  }),
}));

import { getCart } from '@/lib/store/cart';
import StoreHeader from '@/components/store/StoreHeader';
import { PlatformBasePlansSection } from '@/components/store/PlatformBasePlansSection';
import { POST as platformCheckout } from '@/apps/marketing/app/api/store/platform-checkout/route';
import { POST as implementationCheckout } from '@/apps/marketing/app/api/store/implementation-checkout/route';
import { QuickBooksError } from '@/lib/integrations/quickbooks-client';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

beforeEach(() => {
  vi.resetAllMocks();
  h.verifiedUser.mockResolvedValue({
    status: 'authenticated',
    user: { id: 'user-1', email: 'buyer@example.test', user_metadata: {} },
    error: null,
  });
  h.tenantId.mockResolvedValue('tenant-1');
  h.orgId.mockResolvedValue('org-1');
  h.billingKeys.mockResolvedValue(['user:user-1', 'organization:org-1']);
  h.browserCreateClient.mockImplementation(() => ({ auth: { getUser: h.browserUser } }));
  h.browserUser.mockResolvedValue({ data: { user: null }, error: null });
});

// --- Repair 5a: cart count/contents share one source of truth ------------
describe('cart aggregates', () => {
  it('re-derives itemCount and total from items when the stored aggregates are stale', () => {
    localStorage.setItem('efh_shopping_cart', JSON.stringify({
      items: [{ product: { id: 'wb-1', slug: 'workbook', name: 'Workbook', price: 90, category: 'digital-workbook', image: '/x.jpg' }, quantity: 1 }],
      total: 0,
      itemCount: 0,
    }));
    const cart = getCart();
    expect(cart.items).toHaveLength(1);
    expect(cart.itemCount).toBe(1);
    expect(cart.total).toBe(90);
  });
});

// --- Repair 5b: store header reflects the session -------------------------
describe('store header auth state', () => {
  // StoreHeader is synchronous and prerenderable (the packaged-page contract
  // renders it statically), so the account control resolves the browser
  // session on the client after mount. These tests pin the same visible
  // outcomes the server-rendered version pinned — a signed-in buyer sees
  // their account and Sign Out, never Sign In — through that client path.
  it('shows the signed-in buyer and a sign-out control instead of Sign In', async () => {
    h.browserUser.mockResolvedValue({
      data: { user: { id: 'user-1', email: 'buyer@example.test' } },
      error: null,
    });
    render(<StoreHeader />);
    expect(await screen.findByText('buyer@example.test')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign Out' })).toBeTruthy();
    expect(screen.queryByText('Sign In')).toBeNull();
  });

  it('shows Sign In when there is no session', async () => {
    render(<StoreHeader />);
    await waitFor(() => expect(h.browserUser).toHaveBeenCalled());
    expect(screen.getByText('Sign In')).toBeTruthy();
    expect(screen.queryByText('Sign Out')).toBeNull();
  });

  it('keeps the signed-out rendering when the browser client cannot be created', async () => {
    h.browserCreateClient.mockImplementation(() => {
      throw new Error('SUPABASE_CONFIGURATION_MISSING: Database connection configuration is unavailable.');
    });
    render(<StoreHeader />);
    expect(screen.getByText('Sign In')).toBeTruthy();
    expect(screen.queryByText('Sign Out')).toBeNull();
  });
});

// --- Repair 1: plan Subscribe surfaces a truthful, visible error ----------
describe('platform checkout (S-1)', () => {
  it('returns a JSON 503 with the provider reason when QuickBooks invoice creation throws', async () => {
    h.invoice.mockRejectedValue(new QuickBooksError('production_environment_unverified', 'QuickBooks production credentials and company authorization must be verified before connecting.'));
    const response = await platformCheckout(new NextRequest('https://example.test/api/store/platform-checkout', {
      method: 'POST',
      body: JSON.stringify({ planId: 'solo', interval: 'monthly', addonSlugs: [] }),
    }));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.code).toBe('quickbooks_unavailable');
    expect(body.reason).toBe('production_environment_unverified');
    expect(body.error).toContain('No charge was made');
  });

  it('returns the QuickBooks checkout URL when invoice creation succeeds', async () => {
    h.invoice.mockResolvedValue({ providerInvoiceId: '123', paymentUrl: 'https://connect.intuit.com/pay/123' });
    const response = await platformCheckout(new NextRequest('https://example.test/api/store/platform-checkout', {
      method: 'POST',
      body: JSON.stringify({ planId: 'solo', interval: 'monthly', addonSlugs: [] }),
    }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.checkoutUrl).toBe('https://connect.intuit.com/pay/123');
  });

  it('scrolls the checkout error into view on the plans page instead of failing silently', async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: scrollIntoView, configurable: true });
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Secure checkout could not be started because the QuickBooks billing connection is unavailable. No charge was made. Please try again shortly.' }),
    })));
    render(<PlatformBasePlansSection />);
    fireEvent.click(screen.getByRole('button', { name: /Subscribe — \$29\/mo/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('QuickBooks billing connection is unavailable');
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });
});

// --- Repair 2: package deposits report the provider failure reason --------
describe('implementation checkout (S-6)', () => {
  it('includes the QuickBooks failure reason when invoice creation fails', async () => {
    h.invoice.mockRejectedValue(new QuickBooksError('oauth_reauthorization_required', 'QuickBooks authorization expired. Reconnect QuickBooks.'));
    const response = await implementationCheckout(new NextRequest('https://example.test/api/store/implementation-checkout', {
      method: 'POST',
      body: JSON.stringify({
        packageId: 'standalone-launch',
        paymentChoice: 'deposit',
        buyerName: 'Example Buyer',
        buyerEmail: 'buyer@example.test',
        checkoutAttemptId: '11111111-1111-4111-8111-111111111111',
      }),
    }));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toBe('Unable to start secure checkout. Please try again.');
    expect(body.code).toBe('quickbooks_unavailable');
    expect(body.reason).toBe('oauth_reauthorization_required');
  });
});
