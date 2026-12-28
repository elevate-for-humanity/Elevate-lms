/**
 * Paying tax owed from inside the software (Dec 27, 2026).
 *
 * The parity census found this EXISTS-PARTIAL: the calculation computes
 * `amountOwed`, the review prints it, and the tracker already carries an
 * `amount_paid` state — but there was no payment step: no channel
 * hand-off, and no structured place to record the confirmation the IRS
 * issues, so "paid" could only ever be a free-floating tracker claim.
 *
 * Money rule: a customer's tax liability is paid TO THE IRS through
 * IRS-authorized channels only. It never passes through the firm's
 * merchant billing (QuickBooks + PayPal is for the firm's own fees —
 * see refund-payment.ts and self-file-pricing.ts). Every channel below
 * is an official IRS channel that needs no agreement for the firm to
 * direct a customer to it; the software hands the customer off, then
 * records the IRS-issued confirmation reference back onto the return.
 */

export const TAX_PAYMENT_CHANNELS = [
  {
    id: 'irs_direct_pay',
    label: 'IRS Direct Pay',
    url: 'https://www.irs.gov/payments/direct-pay',
    note: 'Free. Pay from a bank account on irs.gov and keep the confirmation number Direct Pay shows at the end.',
    confirmationLabel: 'Direct Pay confirmation number',
    confirmationRequired: true,
  },
  {
    id: 'eftps',
    label: 'EFTPS',
    url: 'https://www.eftps.gov',
    note: 'The IRS treasury payment system. You enroll with the IRS itself; schedule the payment there and keep the EFT acknowledgment number.',
    confirmationLabel: 'EFTPS acknowledgment number',
    confirmationRequired: true,
  },
  {
    id: 'irs_card_processor',
    label: 'Debit or credit card (IRS-authorized processors)',
    url: 'https://www.irs.gov/payments/pay-taxes-by-credit-or-debit-card',
    note: 'The IRS lists its authorized processors on irs.gov. The processor charges its own fee; the IRS does not set it and none of it goes to this office.',
    confirmationLabel: 'Processor confirmation number',
    confirmationRequired: true,
  },
  {
    id: 'check_with_voucher',
    label: 'Check or money order with Form 1040-V',
    url: 'https://www.irs.gov/forms-pubs/about-form-1040-v',
    note: 'Mail the payment voucher from your packet with a check or money order payable to the United States Treasury. Record the check number here.',
    confirmationLabel: 'Check or money order number',
    confirmationRequired: false,
  },
] as const;

export type TaxPaymentChannelId = (typeof TAX_PAYMENT_CHANNELS)[number]['id'];

export function getTaxPaymentChannel(id: unknown): (typeof TAX_PAYMENT_CHANNELS)[number] | null {
  if (typeof id !== 'string') return null;
  return TAX_PAYMENT_CHANNELS.find((c) => c.id === id) ?? null;
}

export const IRS_PAYMENT_AGREEMENT_URL = 'https://www.irs.gov/payments/online-payment-agreement-application';

/**
 * Validate a customer-reported payment before it is recorded. Electronic
 * channels must carry the IRS-issued reference — a payment claim without
 * one stays unrecorded, so the return's audit trail never asserts a
 * payment the record cannot point to.
 */
export function validateTaxPaymentReport(input: {
  channel: unknown;
  amountCents: unknown;
  confirmationReference: unknown;
  amountOwedCents: number;
}): { channel: TaxPaymentChannelId; amountCents: number; confirmationReference: string } | { error: string } {
  const channel = getTaxPaymentChannel(input.channel);
  if (!channel) return { error: 'Choose how you paid the IRS.' };
  const amountCents = typeof input.amountCents === 'number' ? input.amountCents : Number(input.amountCents);
  if (!Number.isFinite(amountCents) || amountCents <= 0 || !Number.isInteger(amountCents)) {
    return { error: 'Enter the amount you paid, in dollars and cents.' };
  }
  if (amountCents > input.amountOwedCents) {
    return { error: 'That is more than this return shows owed. Check the amount before recording it.' };
  }
  const reference =
    typeof input.confirmationReference === 'string' ? input.confirmationReference.trim() : '';
  if (channel.confirmationRequired && reference.length < 4) {
    return { error: `Enter the ${channel.confirmationLabel.toLowerCase()} the IRS gave you.` };
  }
  if (reference.length > 120) {
    return { error: 'That confirmation reference is too long. Copy it exactly as issued.' };
  }
  return { channel: channel.id, amountCents, confirmationReference: reference };
}

/** Remaining balance after a set of recorded payments, in cents. */
export function remainingBalanceCents(amountOwedCents: number, payments: { amountCents: number }[]): number {
  const paid = payments.reduce((sum, p) => sum + (Number.isFinite(p.amountCents) ? p.amountCents : 0), 0);
  return Math.max(0, amountOwedCents - paid);
}
