import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(() => { throw new Error('must not reach auth for rejected terms'); }) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn(() => { throw new Error('must not reach billing for rejected terms'); }) }));

import { POST } from '../../apps/marketing/app/api/programs/enroll/checkout/route';

function request(extra: Record<string, unknown>) {
  return new NextRequest('https://www.elevateforhumanity.org/api/programs/enroll/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ program_slug: 'barber-apprenticeship', ...extra }),
  });
}

describe('program checkout full-payment policy', () => {
  it.each([
    { payment_plan: 'installments' },
    { down_payment_cents: 60000 },
    { payment_method: 'affirm' },
    { payment_method: 'sezzle' },
    { payment_method: 'quickbooks' },
    { invoice_id: 'old-invoice' },
  ])('rejects deferred, partial, or non-PayPal terms before billing: %j', async (body) => {
    const response = await POST(request(body));
    expect(response.status).toBe(400);
  });
});
