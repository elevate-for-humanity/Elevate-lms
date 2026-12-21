// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/apps/marketing/app/api/store/implementation-checkout/route';
import { IMPLEMENTATION_PACKAGES } from '@/lib/store/implementation-packages';

const f = vi.hoisted(() => ({
  limit: vi.fn(), insert: vi.fn(), update: vi.fn(), invoice: vi.fn(), read: vi.fn(), acquire: vi.fn(),
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: f.limit }));
vi.mock('@/lib/billing/full-payment-checkout', () => ({
  assertFullPaymentOnly: () => undefined,
  FullPaymentRequiredError: class FullPaymentRequiredError extends Error {},
  createFullPaymentOrder: f.invoice,
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: () => {
    f.acquire();
    return { from() {
      let action: () => unknown = f.read;
      const q = {
        select() { return q; }, eq() { return q; }, is() { return q; },
        insert(values: unknown) { action = () => f.insert(values); return q; },
        update(values: unknown) { f.update(values); return q; },
        maybeSingle() { return action(); },
      };
      return q;
    }};
  },
}));

const pkg = IMPLEMENTATION_PACKAGES['standalone-launch'];
const input = { packageId: pkg.id, paymentChoice: 'full', buyerName: 'Example',
  buyerEmail: 'buyer@example.test', checkoutAttemptId: '11111111-1111-4111-8111-111111111111' };
const row = { id: 'order-1', package_id: pkg.id, status: 'pending', payment_choice: 'full', customer_email: input.buyerEmail };
function submit(data: unknown = input) {
  return POST(new NextRequest('https://example.test/api/store/implementation-checkout',
    { method: 'POST', body: JSON.stringify(data) }));
}
beforeEach(() => {
  vi.resetAllMocks();
  f.limit.mockResolvedValue(null);
  f.invoice.mockResolvedValue({ providerSessionId: 'ORDER-123', checkoutUrl: 'https://paypal.example/approve', totalCents: pkg.totalCents });
});
it('starts a guest full-payment session for the server price and the winning attempt', async () => {
  f.read.mockResolvedValue({ data: null, error: null });
  f.insert.mockResolvedValue({ data: row, error: null });
  expect((await submit()).status).toBe(200);
  expect(f.invoice).toHaveBeenCalledWith(expect.objectContaining({
    referenceId: 'implementation:order-1',
    fulfillmentType: 'implementation_package',
    lines: [expect.objectContaining({ unitAmountCents: pkg.totalCents })],
  }));
});
it.each([[row, 200], [{ ...row, customer_email: 'other@example.test' }, 409],
  [{ ...row, customer_email: null }, 409], [{ ...row, payment_choice: 'deposit' }, 409]] as const)(
  'rechecks the committed buyer and terms after a concurrent attempt', async (winner, status) => {
    f.read.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: winner });
    f.insert.mockResolvedValue({ error: { code: '23505' } });
    expect((await submit()).status).toBe(status);
    expect(f.invoice).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });
it('keeps a settled order closed', async () => {
  f.read.mockResolvedValue({ data: { ...row, status: 'paid_in_full' } });
  expect((await submit()).status).toBe(409);
  expect(f.invoice).not.toHaveBeenCalled();
});
it('rejects malformed attempts or terms before opening the ledger', async () => {
  for (const body of [null, { ...input, checkoutAttemptId: '-'.repeat(36) }, { ...input, paymentChoice: 'other' }])
    expect((await submit(body)).status).toBe(400);
  expect(f.acquire).not.toHaveBeenCalled();
});

const legacyOrder = { ...row, customer_email: null, checkout_amount_cents: pkg.totalCents, package_total_cents: pkg.totalCents };
const issuedInvoice = { provider: 'quickbooks', provider_invoice_id: 'QB-1', customer_external_key: 'implementation:' + input.buyerEmail,
  customer_email: input.buyerEmail, total_cents: pkg.totalCents, fulfillment_type: 'implementation_package',
  fulfillment_payload: { implementation_order_id: row.id, payment_choice: 'full' } };

it('recovers an unbound legacy order only when no old invoice exists', async () => {
  const issued = null;
  f.read.mockResolvedValueOnce({ data: legacyOrder }).mockResolvedValueOnce({ data: issued })
    .mockResolvedValueOnce({ data: { id: row.id } });
  expect((await submit()).status).toBe(200);
  expect(f.update).toHaveBeenCalledWith({ customer_email: input.buyerEmail, customer_name: input.buyerName });
  expect(f.invoice).toHaveBeenCalledTimes(1);
});
it('does not create a second payment attempt when a legacy invoice is attached', async () => {
  f.read.mockResolvedValueOnce({ data: legacyOrder }).mockResolvedValueOnce({ data: issuedInvoice });
  expect((await submit()).status).toBe(409);
  expect(f.invoice).not.toHaveBeenCalled();
});
it('refuses a legacy attempt already invoiced to someone else or concurrently claimed', async () => {
  f.read.mockResolvedValueOnce({ data: legacyOrder }).mockResolvedValueOnce({ data: { ...issuedInvoice, customer_email: 'other@example.test' } });
  expect((await submit()).status).toBe(409);
  expect(f.update).not.toHaveBeenCalled();
  f.read.mockResolvedValueOnce({ data: legacyOrder }).mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: null });
  expect((await submit()).status).toBe(409);
  expect(f.invoice).not.toHaveBeenCalled();
});
