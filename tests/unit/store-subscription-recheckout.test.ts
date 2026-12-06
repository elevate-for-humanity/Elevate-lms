// @vitest-environment node
import { expect, it, vi } from 'vitest';
vi.mock('@/lib/billing/config', () => ({ assertProviderCanCreateCharges: vi.fn(), loadBillingProviderConfig: vi.fn() }));
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
const base = 'platform:org:starter:monthly:2027-01:cfg';
const restart = base + ':restart:first-id';
const customerKey = 'organization:org';
const checkout = { idempotencyKey: base, customer: { externalKey: customerKey, displayName: 'Fixture', email: 'fixture@example.test' },
  dueDate: '2027-01-21', lines:[{canonicalKey:'platform-plan',name:'Plan',quantity:1,unitAmountCents:900}],
  fulfillment:{type:'platform_subscription',payload:{}} };
function database(status: 'active' | 'canceled') {
  const receipts = [{ id: 'first-id', idempotency_key: base, status:'paid', provider_invoice_id:'old' },
    { id:'restart-id', idempotency_key:restart, status:status === 'active' ? 'paid' : 'open', provider_invoice_id:'new' }]
    .map(row => ({ ...row, total_cents:900, customer_external_key:customerKey, payment_url:'https://connect.intuit.com/pay/' + row.provider_invoice_id }));
  return { from(table: string) {
    const filters: Record<string, string> = {};
    const q = { select: () => q, eq: (field: string, value: string) => { filters[field]=value; return q; },
      maybeSingle: async () => ({ data:table === 'billing_schedules' ? {
        id:'schedule', status, store_checkout_invoice_id:status === 'active' ? 'restart-id' : 'first-id',
      } : receipts.find(row=> filters.id ? row.id === filters.id : row.idempotency_key === filters.idempotency_key) }) };
    return q;
  } };
}
it.each(['canceled', 'active'] as const)('returns the independently initiated restart invoice during %s retries', async status => {
  const provider = createQuickBooksBillingProvider(database(status));
  const result = await provider.createManualInvoice(checkout);
  expect(result.providerInvoiceId).toBe('new');
});
