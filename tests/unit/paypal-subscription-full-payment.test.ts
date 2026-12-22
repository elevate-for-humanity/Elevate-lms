import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  deliver: vi.fn(async () => undefined),
  storeLedger: vi.fn(async () => undefined),
  rpc: vi.fn(async () => ({ data: 'schedule', error: null })),
}));

vi.mock('@/lib/billing/fulfillment', () => ({ fulfillPaidBillingInvoice: state.deliver }));
vi.mock('@/lib/store/subscription-ledger', () => ({ recordStoreSubscriptionPayment: state.storeLedger }));
vi.mock('@/lib/billing/subscription-schedules', () => ({ ensureStoreOrderSubscriptionSchedules: vi.fn() }));
vi.mock('@/lib/billing/dunning', () => ({ clearDunningForSchedule: vi.fn() }));
vi.mock('@/lib/billing/recurring-sweep', () => ({ runRecurringBillingSweep: vi.fn() }));
vi.mock('@/lib/cleaning/outbox', () => ({ processCleaningOutbox: vi.fn() }));
vi.mock('@/lib/cleaning/apply-site-config', () => ({ applyCleaningCommerceConfig: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({}) }));

import { processBillingFulfillmentJobs } from '@/lib/billing/handlers/process-billing-fulfillment';

function paidPaypalDb() {
  const job = {
    id: 'job-1', billing_invoice_id: 'receipt-1', fulfillment_type: 'platform_subscription',
    payload: {}, attempts: 0,
  };
  const invoice = {
    provider: 'paypal', status: 'paid', fulfillment_type: 'platform_subscription',
    fulfillment_payload: { billing_provider: 'paypal', user_id: 'buyer', plan_id: 'solo', billing_interval: 'monthly' },
    paid_at: '2026-12-20T12:00:00Z', customer_email: 'buyer@example.test', total_cents: 2900,
    customer_external_key: 'organization:org-1', billing_schedule_id: null,
  };
  return {
    rpc: state.rpc,
    from(table: string) {
      const query: any = {
        select: () => query,
        in: () => query,
        lt: () => query,
        order: () => query,
        limit: async () => ({ data: [job], error: null }),
        update: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: table === 'billing_invoices' ? invoice : { id: job.id }, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
      };
      return query;
    },
  };
}

describe('PayPal subscription capture', () => {
  it('delivers only the paid first term and does not create a manual renewal schedule', async () => {
    state.deliver.mockClear();
    state.storeLedger.mockClear();
    state.rpc.mockClear();
    const result = await processBillingFulfillmentJobs(paidPaypalDb() as never, 1, ['receipt-1']);
    expect(result).toMatchObject({ completed: 1, failed: 0 });
    expect(state.deliver).toHaveBeenCalledOnce();
    expect(state.storeLedger).not.toHaveBeenCalled();
    expect(state.rpc).not.toHaveBeenCalled();
  });
});
