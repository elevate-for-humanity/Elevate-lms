// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
const provider = vi.hoisted(() => vi.fn());
vi.mock('@/lib/integrations/quickbooks-client', () => ({
  loadQuickBooksConfig: async () => ({}), quickBooksRequest: provider,
}));
import { deliverImplementationInvoice } from '@/lib/billing/deliver-implementation-invoice';
const schedule = { id: 'schedule', customer_external_key: 'implementation:buyer@example.test',
  customer_email: 'Buyer@example.test', next_invoice_date: '2027-01-01', fulfillment_payload: { implementation_order_id: 'order' } };
const order = { billing_provider: 'quickbooks', customer_email: 'buyer@example.test',
  status: 'deposit_paid', amount_paid_cents: 3000, installment_amount_cents: 2500 };
const invoice = { Id: '302', TotalAmt: 25, Balance: 25, BillEmail: { Address: schedule.customer_email },
  PrivateNote: 'Scheduled monthly Elevate invoice | key=schedule:schedule:2027-01-01', EmailStatus: 'NotSet' };
function database(purchase = order) {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: purchase }) };
  return { from: () => query };
}
beforeEach(() => provider.mockReset());
it('delivers the exact open installment to the verified guest and uses one repeatable provider request ID', async () => {
  for (let attempt = 0; attempt < 2; attempt++) {
    provider.mockResolvedValueOnce({ Invoice: invoice }).mockResolvedValueOnce({ Invoice: { Id: '302', EmailStatus: 'EmailSent' } });
    await deliverImplementationInvoice(database(), schedule, '302', 2500);
  }
  const first = provider.mock.calls[1];
  expect(first[2]).toMatch(/^invoice\/302\/send\?sendTo=buyer%40example.test&requestid=[a-f0-9]{50}$/);
  expect(first[3]).toEqual({ method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: '' });
  expect(provider.mock.calls[3][2]).toEqual(first[2]);
});
it.each([{ EmailStatus: 'EmailSent' }, { Balance: 0 }])('keeps a delivered or settled invoice from sending again', async status => {
  provider.mockResolvedValueOnce({ Invoice: { ...invoice, ...status } });
  await deliverImplementationInvoice(database(), schedule, '302', 2500);
  expect(provider).toHaveBeenCalledTimes(1);
});
it('keeps an unconfirmed delivery retryable', async () => {
  provider.mockResolvedValueOnce({ Invoice: invoice }).mockResolvedValueOnce({ Invoice: invoice });
  await expect(deliverImplementationInvoice(database(), schedule, '302', 2500)).rejects.toThrow('not confirmed');
});
it('keeps a changed customer or receipt on hold', async () => {
  provider.mockResolvedValueOnce({ Invoice: { ...invoice, BillEmail: { Address: 'different@example.test' } } });
  await expect(deliverImplementationInvoice(database(), schedule, '302', 2500)).rejects.toThrow('could not be verified');
  expect(provider).toHaveBeenCalledTimes(1);
});
