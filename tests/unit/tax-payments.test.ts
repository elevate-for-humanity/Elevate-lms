import { describe, it, expect } from 'vitest';
import {
  TAX_PAYMENT_CHANNELS,
  remainingBalanceCents,
  validateTaxPaymentReport,
} from '@/lib/tax-software/tax-payments';

describe('tax liability payments', () => {
  it('offers only IRS channels — nothing routes through firm billing', () => {
    for (const channel of TAX_PAYMENT_CHANNELS) {
      expect(channel.url).toMatch(/irs\.gov|eftps\.gov/);
    }
  });

  it('requires the IRS confirmation reference on electronic channels', () => {
    const missing = validateTaxPaymentReport({
      channel: 'irs_direct_pay',
      amountCents: 50000,
      confirmationReference: '',
      amountOwedCents: 50000,
    });
    expect('error' in missing).toBe(true);
    const ok = validateTaxPaymentReport({
      channel: 'irs_direct_pay',
      amountCents: 50000,
      confirmationReference: 'DP-2026-88412',
      amountOwedCents: 50000,
    });
    expect('error' in ok).toBe(false);
  });

  it('allows a check payment recorded by check number', () => {
    const ok = validateTaxPaymentReport({
      channel: 'check_with_voucher',
      amountCents: 12500,
      confirmationReference: 'check 1042',
      amountOwedCents: 50000,
    });
    expect('error' in ok).toBe(false);
  });

  it('rejects overpayment against the remaining balance and bad amounts', () => {
    expect(
      'error' in
        validateTaxPaymentReport({
          channel: 'eftps',
          amountCents: 60000,
          confirmationReference: 'EFT-99120',
          amountOwedCents: 50000,
        }),
    ).toBe(true);
    expect(
      'error' in
        validateTaxPaymentReport({
          channel: 'eftps',
          amountCents: 0,
          confirmationReference: 'EFT-99120',
          amountOwedCents: 50000,
        }),
    ).toBe(true);
  });

  it('computes the remaining balance across partial payments', () => {
    expect(remainingBalanceCents(50000, [{ amountCents: 20000 }, { amountCents: 12500 }])).toBe(
      17500,
    );
    expect(remainingBalanceCents(50000, [{ amountCents: 50000 }])).toBe(0);
    expect(remainingBalanceCents(50000, [])).toBe(50000);
  });
});
