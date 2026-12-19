// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ManualInvoiceInput } from '@/lib/billing/contracts';

const state = vi.hoisted(() => ({
  request: vi.fn(), existing: null as Record<string, any> | null,
  writes: [] as Record<string, unknown>[],
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/billing/config', () => ({
  assertProviderCanCreateCharges: vi.fn(),
  loadBillingProviderConfig: async () => ({ primary: 'quickbooks' }),
}));
vi.mock('@/lib/integrations/quickbooks-client', () => ({
  escapeQuickBooksQuery: (value: string) => value,
  loadQuickBooksConfig: async () => ({}),
  quickBooksRequest: (...args: unknown[]) => state.request(...args),
}));
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';

const input: ManualInvoiceInput = {
  idempotencyKey: 'program:enrollment',
  customer: { externalKey: 'user:student', displayName: 'QA Student', email: 'qa@example.test' },
  lines: [{ canonicalKey: 'program-nail', name: 'Nail Technician', quantity: 1, unitAmountCents: 60000 }],
  dueDate: '2027-01-04',
  fulfillment: { type: 'program_enrollment', payload: {
    enrollment_id: 'enrollment', student_id: 'student', program_id: 'nail',
    total_tuition_cents: 600000, required_amount_cents: 60000, payment_plan: 'installments',
  }},
};

function database() {
  return { from: () => {
    const q = {
      select: () => q, eq: () => q,
      maybeSingle: async () => ({ data: state.existing, error: null }),
      single: async () => ({ data: { id: 'local' }, error: null }),
      insert: (v: Record<string, unknown>) => { state.writes.push(v); return q; },
      update: (v: Record<string, unknown>) => { state.writes.push(v); return q; },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
    };
    return q;
  }};
}
const providerInvoice = (total: unknown) => ({
  Id: '42', TotalAmt: total, InvoiceLink: 'https://connect.intuit.com/pay/42',
});
function respond(total: unknown) {
  state.request.mockImplementation(async (_db, _config, path: string) => {
    if (path.startsWith('query?') && decodeURIComponent(path).includes('Customer'))
      return { QueryResponse: { Customer: [{ Id: 'customer' }] } };
    if (path.startsWith('query?') && decodeURIComponent(path).includes('Item'))
      return { QueryResponse: { Item: [{ Id: 'item', Name: 'Nail' }] } };
    if (path.startsWith('invoice?') || path.startsWith('invoice/42?'))
      return { Invoice: providerInvoice(total) };
    throw new Error('Unexpected provider request');
  });
}
function existing() {
  state.existing = { id: 'local', provider_invoice_id: '42', status: 'open',
    total_cents: 60000, payment_url: 'https://connect.intuit.com/pay/42',
    customer_external_key: input.customer.externalKey, customer_email: input.customer.email,
    fulfillment_type: 'program_enrollment', fulfillment_payload: input.fulfillment!.payload,
  };
}
describe('program invoice amount attestation', () => {
  beforeEach(() => { state.request.mockReset(); state.existing = null; state.writes.length = 0; });
  it.each([601, 599, undefined])('withholds a mismatched new provider total %s but preserves its ID', async total => {
    respond(total);
    await expect(createQuickBooksBillingProvider(database()).createManualInvoice(input)).rejects.toThrow('could not be verified');
    expect(state.writes).toContainEqual(expect.objectContaining({
      provider_invoice_id: '42', status: 'open', payment_url: null,
    }));
    expect(state.request.mock.calls.filter(call => String(call[2]).startsWith('invoice?'))).toHaveLength(1);
  });
  it('returns the link for an exact new provider amount', async () => {
    respond(600);
    await expect(createQuickBooksBillingProvider(database()).createManualInvoice(input)).resolves.toMatchObject({
      totalCents: 60000, providerInvoiceId: '42', paymentUrl: 'https://connect.intuit.com/pay/42',
    });
  });
  it.each([601, 599, undefined])('does not expose a cached link on a mismatched retry %s', async total => {
    existing(); respond(total);
    await expect(createQuickBooksBillingProvider(database()).createManualInvoice(input)).rejects.toThrow('could not be verified');
    expect(state.request.mock.calls.map(call => call[2])).toEqual(['invoice/42?include=invoiceLink']);
    expect(state.writes).toHaveLength(0);
  });
  it('reuses an exact provider invoice on retry without issuing a second one', async () => {
    existing(); respond(600);
    await expect(createQuickBooksBillingProvider(database()).createManualInvoice(input)).resolves.toMatchObject({
      totalCents: 60000, providerInvoiceId: '42', paymentUrl: 'https://connect.intuit.com/pay/42',
    });
    expect(state.request.mock.calls.map(call => call[2])).toEqual(['invoice/42?include=invoiceLink']);
    expect(state.writes).toHaveLength(0);
  });
});
