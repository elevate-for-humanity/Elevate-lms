// @vitest-environment node
import { createHmac } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { QuickBooksError } from '@/lib/integrations/quickbooks-client';
const state = vi.hoisted(() => ({
  total: 498000,
  providerMarker: '',
  storedMarker: '',
  voided: false,
  paidAt: null as string | null,
  changedDuringRead: false,
  badPayment: null as Error | null,
  guard: vi.fn(),
  update: vi.fn(),
  queue: vi.fn(),
}));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/integrations/quickbooks-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/integrations/quickbooks-client')>()),
  loadQuickBooksConfig: async () => ({ realmId: 'store-realm' }),
  quickBooksRequest: async (_db: unknown, _config: unknown, path: string) => {
    if (path === 'payment/unavailable') throw state.badPayment;
    if (path === 'payment/8') {
      return { Payment: { Id: '8', Line: [{ LinkedTxn: [{ TxnId: '799', TxnType: 'Invoice' }] }] } };
    }
    return {
      Invoice: {
        Id: '799',
        Balance: 0,
        TotalAmt: state.voided ? 0 : 600,
        TxnStatus: state.voided ? 'Voided' : undefined,
        CustomerRef: { value: '24' },
        PrivateNote: state.providerMarker,
      },
    };
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      let updating = false;
      const q: any = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          if (updating) state.guard(column, value);
          return q;
        },
        is: (column: string, value: unknown) => {
          state.guard(column, value);
          return q;
        },
        update: (values: unknown) => {
          updating = true;
          state.update(values);
          return q;
        },
        maybeSingle: async () => ({
          error: null,
          data: updating
            ? state.changedDuringRead ? null : {
                id: 'tracked',
                fulfillment_type: 'program_enrollment',
                fulfillment_payload: { required_amount_cents: 60000 },
              }
            : {
                total_cents: state.total,
                paid_at: state.paidAt,
                updated_at: '2026-01-01T00:00:00Z',
                provider_payload: { CustomerRef: { value: '24' } },
                fulfillment_payload: { checkout_revision_marker: state.storedMarker },
              },
        }),
        upsert: (values: unknown) => {
          state.queue(table, values);
          return { error: null };
        },
      };
      return q;
    },
  }),
}));
import { POST } from '@/apps/marketing/app/api/webhooks/quickbooks/route';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  state.providerMarker = '';
  state.storedMarker = '';
  state.voided = false;
  state.paidAt = null;
  state.changedDuringRead = false;
  state.badPayment = null;
});
it('also waits for a same-amount coupon or schedule revision before delivering a paid invoice', async () => {
  state.total = 60000;
  state.providerMarker = `checkout-revision=${'a'.repeat(64)}`;
  expect((await POST(request())).status).toBe(500);
  expect(state.update).not.toHaveBeenCalled();
  state.storedMarker = state.providerMarker;
  expect((await POST(request())).status).toBe(200);
  expect(state.queue).toHaveBeenCalledOnce();
});
it('continues recording provider-confirmed voids without treating the zeroed total as paid tuition', async () => {
  state.total = 60000;
  state.voided = true;
  expect((await POST(request())).status).toBe(200);
  expect(state.update).toHaveBeenCalledWith(
    expect.objectContaining({ status: 'void', paid_at: null }),
  );
  expect(state.queue).not.toHaveBeenCalled();
});
const request = (payload?: unknown) => {
  vi.stubEnv('QB_WEBHOOK_VERIFIER_TOKEN', 'test-verifier');
  const body = JSON.stringify(payload ?? {
    eventNotifications: [{ realmId: 'store-realm', dataChangeEvent: { entities: [{ name: 'Invoice', id: '799' }] } }],
  });
  return new NextRequest('https://example.test/webhook', {
    method: 'POST',
    body,
    headers: {
      'intuit-signature': createHmac('sha256', 'test-verifier').update(body).digest('base64'),
    },
  });
};
it('retries a paid deposit webhook until the old full-tuition ledger has reconciled', async () => {
  state.total = 498000;
  expect((await POST(request())).status).toBe(500);
  expect(state.update).not.toHaveBeenCalled();
  expect(state.queue).not.toHaveBeenCalled();
  state.total = 60000;
  expect((await POST(request())).status).toBe(200);
  expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'paid' }));
  expect(state.queue).toHaveBeenCalledWith(
    'billing_fulfillment_jobs',
    expect.objectContaining({ payload: expect.objectContaining({ required_amount_cents: 60000 }) }),
  );
});

it('settles a signed payment CloudEvent after reading its linked invoice from the connected company', async () => {
  state.total = 60000;
  const response = await POST(request([
    { type: 'qbo.payment.created.v1', intuitaccountid: 'store-realm', intuitentityid: '8' },
    { type: 'qbo.invoice.updated.v1', intuitaccountid: 'store-realm', intuitentityid: '799' },
    { type: 'qbo.invoice.updated.v1', intuitaccountid: 'another-realm', intuitentityid: '250' },
  ]));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, processed: 1 });
  expect(state.queue).toHaveBeenCalledOnce();
});

it('preserves the first payment time on duplicate deliveries', async () => {
  state.total = 60000;
  state.paidAt = '2026-01-05T12:12:00Z';
  expect((await POST(request())).status).toBe(200);
  expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ paid_at: state.paidAt }));
  expect(state.guard).toHaveBeenCalledWith('paid_at', state.paidAt);
  expect(state.queue).toHaveBeenCalledOnce();
});

it('retries a concurrent payment or invoice edit before enqueuing the stale result', async () => {
  state.total = 60000;
  state.changedDuringRead = true;
  expect((await POST(request())).status).toBe(500);
  expect(state.guard).toHaveBeenCalledWith('updated_at', '2026-01-01T00:00:00Z');
  expect(state.guard).toHaveBeenCalledWith('paid_at', null);
  expect(state.queue).not.toHaveBeenCalled();
});

it.each([
  { status: 400, fault: '610', expected: 200 },
  { status: 500, fault: '610', expected: 500 },
  { status: 403, fault: '610', expected: 500 },
  { status: 400, fault: '2020', expected: 500 },
])('processes other verified invoices when a payment lookup returns $status / $fault', async ({ status, fault, expected }) => {
  state.total = 60000;
  state.badPayment = new QuickBooksError('provider_request_failed', 'lookup failed', status, fault);
  const response = await POST(request([
    { type: 'qbo.payment.created.v1', intuitaccountid: 'store-realm', intuitentityid: 'unavailable' },
    { type: 'qbo.payment.created.v1', intuitaccountid: 'store-realm', intuitentityid: '8' },
    { type: 'qbo.invoice.updated.v1', intuitaccountid: 'store-realm', intuitentityid: '799' },
  ]));
  expect(state.queue).toHaveBeenCalledOnce();
  expect(response.status).toBe(expected);
});

it('settles a linked invoice even when a different payment in the batch needs a retry', async () => {
  state.total = 60000;
  state.badPayment = new Error('Connection interrupted');
  const response = await POST(request([
    { type: 'qbo.payment.created.v1', intuitaccountid: 'store-realm', intuitentityid: 'unavailable' },
    { type: 'qbo.payment.created.v1', intuitaccountid: 'store-realm', intuitentityid: '8' },
  ]));
  expect(response.status).toBe(500);
  expect(state.queue).toHaveBeenCalledOnce();
});
