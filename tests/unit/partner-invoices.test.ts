import { describe, expect, it } from 'vitest';
import {
  computePartnerInvoiceTotalCents,
  dollarsToCents,
  parsePartnerLineItems,
  partnerInvoiceTransition,
  validateDueDate,
} from '@/lib/billing/partner-invoices';

describe('partner invoice line items', () => {
  it('parses dollar-string amounts into cents and totals them', () => {
    const parsed = parsePartnerLineItems([
      { description: 'Host shop training services — December', quantity: 2, unitAmount: '500.00' },
      { description: 'Apprentice supervision', quantity: 1, unitAmount: '250.50' },
    ]);
    expect('items' in parsed).toBe(true);
    if ('items' in parsed) {
      expect(parsed.items[0].unitAmountCents).toBe(50000);
      expect(computePartnerInvoiceTotalCents(parsed.items)).toBe(125050);
    }
  });

  it('accepts explicit cent amounts', () => {
    const parsed = parsePartnerLineItems([
      { description: 'Employer OJT reimbursement', quantity: 3, unitAmountCents: 10000 },
    ]);
    expect('items' in parsed).toBe(true);
    if ('items' in parsed) expect(computePartnerInvoiceTotalCents(parsed.items)).toBe(30000);
  });

  it('rejects empty, undescribed, and non-positive line items', () => {
    expect('error' in parsePartnerLineItems([])).toBe(true);
    expect('error' in parsePartnerLineItems([{ description: '', quantity: 1, unitAmount: '10.00' }])).toBe(true);
    expect('error' in parsePartnerLineItems([{ description: 'x', quantity: 1, unitAmount: '0.00' }])).toBe(true);
    expect('error' in parsePartnerLineItems([{ description: 'x', quantity: 0, unitAmount: '10.00' }])).toBe(true);
    expect('error' in parsePartnerLineItems([{ description: 'x', quantity: 1.5, unitAmount: '10.00' }])).toBe(true);
  });

  it('converts dollars to cents exactly', () => {
    expect(dollarsToCents('0.01')).toBe(1);
    expect(dollarsToCents('84.23')).toBe(8423);
    expect(dollarsToCents('1000')).toBe(100000);
    expect(dollarsToCents('1.005')).toBe(null);
    expect(dollarsToCents('-5')).toBe(null);
    expect(dollarsToCents('abc')).toBe(null);
  });
});

describe('partner invoice due dates', () => {
  it('accepts empty and real dates, rejects impossible ones', () => {
    expect(validateDueDate('')).toEqual({ dueAt: null });
    expect(validateDueDate('2027-01-15')).toEqual({ dueAt: '2027-01-15' });
    expect('error' in validateDueDate('2027-02-30')).toBe(true);
    expect('error' in validateDueDate('01/15/2027')).toBe(true);
  });
});

describe('partner invoice lifecycle', () => {
  it('allows send only from draft', () => {
    expect(partnerInvoiceTransition('draft', 'send')).toBe('sent');
    expect(partnerInvoiceTransition('sent', 'send')).toBe(null);
    expect(partnerInvoiceTransition('paid', 'send')).toBe(null);
  });

  it('allows void from draft or sent, never from paid', () => {
    expect(partnerInvoiceTransition('draft', 'void')).toBe('void');
    expect(partnerInvoiceTransition('sent', 'void')).toBe('void');
    expect(partnerInvoiceTransition('paid', 'void')).toBe(null);
    expect(partnerInvoiceTransition('void', 'void')).toBe(null);
  });

  it('allows mark_paid from draft or sent only', () => {
    expect(partnerInvoiceTransition('draft', 'mark_paid')).toBe('paid');
    expect(partnerInvoiceTransition('sent', 'mark_paid')).toBe('paid');
    expect(partnerInvoiceTransition('paid', 'mark_paid')).toBe(null);
    expect(partnerInvoiceTransition('void', 'mark_paid')).toBe(null);
  });
});
