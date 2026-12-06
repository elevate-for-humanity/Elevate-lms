import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { quickBooksWebhookChanges, invoicesLinkedToPayment, normalizeQuickBooksInvoiceStatus, verifyQuickBooksWebhook } from '@/lib/billing/quickbooks-webhook';

describe('QuickBooks webhook normalization', () => {
  it('verifies Intuit HMAC signatures', () => {
    const body = '{"eventNotifications":[]}';
    const signature = createHmac('sha256', 'secret').update(body).digest('base64');
    expect(verifyQuickBooksWebhook(body, signature, 'secret')).toBe(true);
    expect(verifyQuickBooksWebhook(body + 'x', signature, 'secret')).toBe(false);
  });
  it('deduplicates invoice ids', () => {
    const event = { eventNotifications: [{ realmId: 'company-a', dataChangeEvent: { entities: [{ name: 'Invoice', id: '1' }, { name: 'Invoice', id: '1' }, { name: 'Customer', id: '2' }] } }] };
    expect([...quickBooksWebhookChanges(event, 'company-a').invoices]).toEqual(['1']);
  });
  it('routes repeated CloudEvents only for the connected company', () => {
    const change = { type: 'qbo.invoice.updated.v1', intuitentityid: '18', intuitaccountid: 'a' };
    const events = [change, change, { ...change, intuitaccountid: 'b', intuitentityid: '99' },
      { ...change, type: 'qbo.payment.created.v1', intuitentityid: '24' }, null];
    const result = quickBooksWebhookChanges(events, 'a');
    expect([...result.invoices]).toEqual(['18']);
    expect([...result.payments]).toEqual(['24']);
    expect(quickBooksWebhookChanges(events, '').invoices.size).toBe(0);
    expect(invoicesLinkedToPayment({ Line: [{ LinkedTxn: [
      { TxnType: 'Invoice', TxnId: '18' }, { TxnType: 'Invoice', TxnId: '18' },
      { TxnType: 'CreditMemo', TxnId: '27' },
    ] }] })).toEqual(['18']);
  });
  it('maps paid and void invoices', () => {
    expect(normalizeQuickBooksInvoiceStatus({ Balance: 0 })).toBe('paid');
    expect(normalizeQuickBooksInvoiceStatus({ Balance: 5 })).toBe('open');
    expect(normalizeQuickBooksInvoiceStatus({ Balance: 0, TxnStatus: 'Voided' })).toBe('void');
  });
  it('never grants paid access from a missing or invalid balance', () => {
    for (const Balance of [undefined, NaN, Infinity, -1]) {
      expect(() => normalizeQuickBooksInvoiceStatus({ Balance })).toThrow('verified');
    }
  });
});
