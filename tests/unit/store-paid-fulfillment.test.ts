import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const state = vi.hoisted(() => ({
  status: 'paid',
  type: 'platform_subscription',
  completeError: false,
  completionLost: false,
  confirmedByRead: false,
  filters: [] as any[],
  claimed: true,
  ledgerError: false,
  scheduleError: false,
  recordFailure: vi.fn(),
  scheduleInvoices: [] as string[],
  ledgerCalls: [] as string[],
  calls: [] as any[],
}));
vi.mock('@/lib/store/subscription-ledger', () => ({
  recordStoreSubscriptionPayment: async (id: string) => {
    state.ledgerCalls.push(id);
    if (state.ledgerError) throw Error('Store ledger unavailable');
  },
}));
vi.mock('@/lib/billing/fulfillment', () => ({
  fulfillPaidBillingInvoice: async (_db: unknown, job: any) => {
    state.calls.push(job);
  },
}));
vi.mock('@/lib/billing/recurring-sweep', () => ({
  runRecurringBillingSweep: async () => ({ ok: true }),
}));
vi.mock('@/lib/cleaning/apply-site-config', () => ({
  applyCleaningCommerceConfig: async () => ({ applied: false, alreadyApplied: true }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    rpc: async (name: string, input: { p_invoice_id: string }) => {
      expect(name).toBe('schedule_paid_store_subscription');
      state.scheduleInvoices.push(input.p_invoice_id);
      return { data: state.scheduleError ? null : 'schedule', error: state.scheduleError ? new Error('unavailable') : null };
    },
    from: (table: string) => {
      let update: any;
      const job = {
        id: 'job',
        billing_invoice_id: 'invoice',
        fulfillment_type: 'platform_subscription',
        payload: { organization_id: 'wrong' },
        attempts: 0,
      };
      const q: any = {
        select: () => q,
        eq: (column:string,value:unknown) => { state.filters.push([update?.status,column,value]); return q; },
        in: (column:string,value:unknown) => { state.filters.push([update?.status,column,value]); return q; },
        lt: () => q,
        order: () => q,
        limit: async () => ({ data: [job], error: null }),
        update: (value: any) => {
          update = value;
          if (value.status === 'failed') state.recordFailure(value.last_error);
          return q;
        },
        maybeSingle: async () =>
          table === 'billing_invoices'
            ? {
                data: {
                  // The fulfillment handler's ledger/schedule steps run
                  // for QuickBooks invoices (the provider these delivery
                  // tests exercise); real billing_invoices rows always
                  // carry a provider, so the snapshot must name it.
                  provider: 'quickbooks',
                  paid_at: '2026-10-31T10:00:00Z',
                  customer_email: 'buyer@example.test',
                  status: state.status,
                  fulfillment_type: state.type,
                  fulfillment_payload: { organization_id: 'authorized' },
                },
              }
            : update?.status === 'completed' && (state.completeError || state.completionLost)
              ? { data: null, error: state.completeError ? new Error('database failed') : null }
              : !update ? { data: state.confirmedByRead ? { id:'job',status:'completed',attempts:1 } : null }
              : { data: state.claimed ? { id: 'job' } : null },
        then: (resolve: any) =>
          Promise.resolve({
            error:
              state.completeError && update?.status === 'completed'
                ? new Error('database failed')
                : null,
          }).then(resolve),
      };
      return q;
    },
  }),
}));
import { POST } from '@/apps/admin/app/api/cron/process-billing-fulfillment/route';
function request(auth = true) {
  return new NextRequest('https://example.test/api/cron/process-billing-fulfillment', {
    method: 'POST',
    headers: auth ? { authorization: 'Bearer test-cron' } : {},
  });
}
beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'test-cron');
  state.status = 'paid';
  state.type = 'platform_subscription';
  state.completeError = false;
  state.filters = [];
  state.recordFailure.mockClear();
  state.completionLost = false;
  state.confirmedByRead = false;
  state.claimed = true;
  state.calls.length = 0;
  state.ledgerCalls.length = 0;
  state.ledgerError = false;
  state.scheduleError = false;
  state.scheduleInvoices.length = 0;
});
describe('Paid subscription delivery', () => {
  it('keeps delivery retryable and does not grant access when the Store rejects the receipt', async () => {
    state.ledgerError = true;
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect(state.calls).toHaveLength(0);
    expect(await response.json()).toMatchObject({ completed: 0, failed: 1 });
    expect(state.ledgerCalls).toEqual(['invoice']);

  });
  it('uses the authoritative paid invoice snapshot rather than queue payload', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(state.calls[0].payload).toEqual({ organization_id: 'authorized' });
    expect(state.calls[0]).toMatchObject({
      paid_at: '2026-10-31T10:00:00Z',
      customer_email: 'buyer@example.test',
    });
    expect(await response.json()).toMatchObject({ ok: true, completed: 1, failed: 0 });
  });
  for (const status of ['open', 'draft', 'void', 'failed'])
    it(`does not grant access for a ${status} invoice`, async () => {
      state.status = status;
      const response = await POST(request());
      expect(response.status).toBe(207);
      expect(state.calls).toHaveLength(0);
    });
  it('retries schedule setup after verified delivery if the schedule write failed', async () => {
    state.scheduleError = true;
    expect((await POST(request())).status).toBe(207);
    expect(state.scheduleInvoices).toEqual(['invoice']);
    expect(state.recordFailure).toHaveBeenCalledWith('unavailable');
  });
  it('rejects a mismatched fulfillment type', async () => {
    state.type = 'individual_app_subscription';
    expect((await POST(request())).status).toBe(207);
    expect(state.calls).toHaveLength(0);
  });
  it('does not report completion when its durable completion write fails', async () => {
    state.completeError = true;
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect(await response.json()).toMatchObject({ ok: false, completed: 0, failed: 1 });
  });
  it('does not requeue a delivered invoice on a stale completion update', async () => {
    state.completionLost = true;
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect(state.recordFailure).not.toHaveBeenCalled();
    expect(state.filters).toContainEqual(['processing', 'attempts', 0]);
    expect(state.filters).toContainEqual(['completed', 'attempts', 1]);
    expect(state.filters).toContainEqual(['completed', 'status', 'processing']);
  });
  it('reconciles an ambiguous acknowledgement with a durable receipt without repeating delivery', async () => {
    state.completeError = state.confirmedByRead = true;
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(state.calls).toHaveLength(1);
    expect(state.recordFailure).not.toHaveBeenCalled();
  });
  it('restricts inline dispatch to the requested pending invoice', async () => {
    const {processBillingFulfillmentJobs} = await import('@/lib/billing/handlers/process-billing-fulfillment');
    const {requireAdminClient} = await import('@/lib/supabase/admin');
    await processBillingFulfillmentJobs(await requireAdminClient(), 1, ['invoice']);
    expect(state.filters).toContainEqual([undefined,'billing_invoice_id',['invoice']]);
    expect(state.filters).toContainEqual([undefined,'status',['pending']]);
    expect(state.filters).toContainEqual(['processing','status',['pending']]);
  });
  it('skips a job claimed by another worker', async () => {
    state.claimed = false;
    const response = await POST(request());
    expect(await response.json()).toMatchObject({ skipped: 1, completed: 0, failed: 0 });
    expect(state.calls).toHaveLength(0);
  });
  it('requires the scheduler secret', async () => {
    expect((await POST(request(false))).status).toBe(401);
    expect(state.calls).toHaveLength(0);
  });
});
