// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/apps/marketing/app/api/store/implementation-checkout/route';
import { IMPLEMENTATION_PACKAGES } from '@/lib/store/implementation-packages';

const f = vi.hoisted(() => ({
  limit: vi.fn(), insert: vi.fn(), update: vi.fn(), invoice: vi.fn(), read: vi.fn(), acquire: vi.fn(),
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: f.limit }));
vi.mock('@/lib/billing/providers/quickbooks', () => ({
  createQuickBooksBillingProvider: () => ({ createManualInvoice: f.invoice }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: () => {
    f.acquire();
    return { from() {
      let action: () => unknown = f.read;
      const q = {
        select() { return q; }, eq() { return q; },
        insert(values: unknown) { action = () => f.insert(values); return q; },
        update(values: unknown) { f.update(values); return q; },
        maybeSingle() { return action(); },
      };
      return q;
    }};
  },
}));

const pkg = IMPLEMENTATION_PACKAGES['standalone-launch'];
const input = { packageId: pkg.id, paymentChoice: 'deposit', buyerName: 'Example',
  buyerEmail: 'buyer@example.test', checkoutAttemptId: '11111111-1111-4111-8111-111111111111' };
const row = { id: 'order-1', package_id: pkg.id, status: 'pending', payment_choice: 'deposit', customer_email: input.buyerEmail };
function submit(data: unknown = input) {
  return POST(new NextRequest('https://example.test/api/store/implementation-checkout',
    { method: 'POST', body: JSON.stringify(data) }));
}
beforeEach(() => {
  vi.resetAllMocks();
  f.limit.mockResolvedValue(null);
  f.invoice.mockResolvedValue({ providerInvoiceId: '123', paymentUrl: 'https://connect.intuit.com/pay/123' });
});
it('starts a guest invoice for the server price and the winning attempt', async () => {
  f.read.mockResolvedValue({ data: null, error: null });
  f.insert.mockResolvedValue({ data: row, error: null });
  expect((await submit()).status).toBe(200);
  expect(f.invoice).toHaveBeenCalledWith(expect.objectContaining({
    idempotencyKey: 'implementation:order-1:deposit',
    lines: [expect.objectContaining({ unitAmountCents: pkg.depositCents })],
  }));
});
it.each([[row, 200], [{ ...row, customer_email: 'other@example.test' }, 409],
  [{ ...row, customer_email: null }, 409], [{ ...row, payment_choice: 'full' }, 409]] as const)(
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
