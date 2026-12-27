import { getInitialProgramInvoiceCents } from './deposit-policy';
import { BARBER_PRICING } from './pricing';

export function downPaymentCents(value: string): number {
  return /^\d+(?:\.\d{0,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN;
}

/** Untouched public inputs follow canonical tuition; explicit edits survive pricing refresh.
 * Keep invalid edits visible for validation rather than silently replacing them. */
export function publicInstallmentInput(
  slug: string,
  tuitionCents: number,
  selection: { slug: string; value: string } | null,
): string {
  return selection?.slug === slug
    ? selection.value
    : String(getInitialProgramInvoiceCents(slug, tuitionCents) / 100);
}

/** Shared by the calculator, checkout and manual-invoice schedule. All money is cents. */
export function programInstallmentTerms(
  slug: string,
  tuitionCents: number,
  downPaymentCents?: number,
) {
  const minimum = getInitialProgramInvoiceCents(slug, tuitionCents);
  const down = downPaymentCents ?? minimum;
  if (!Number.isSafeInteger(down) || down < minimum || down > tuitionCents)
    throw new Error(
      `Choose a down payment between $${(minimum / 100).toFixed(2)} and $${(tuitionCents / 100).toFixed(2)}.`,
    );
  const balance = tuitionCents - down;
  return { downPaymentCents: down, ...installmentSchedule(slug, balance) };
}

/**
 * Owner-ruled self-pay installment shapes (Elizabeth, Dec 24, 2026):
 * - Barber Apprenticeship: $600 down, then weekly invoices over BARBER_PRICING.paymentTermWeeks.
 * - The $6,000 beauty apprenticeships (nail technician, esthetician, cosmetology):
 *   $600 deposit + $100/week. No other shape may be quoted or billed for these programs.
 * Every other program keeps the generic 3-monthly split until the owner rules otherwise.
 * This module is the single source: the calculator, the public pricing API,
 * checkout and the manual-invoice schedule all derive from it.
 */
export const WEEKLY_100_PROGRAM_SLUGS = new Set([
  'nail-technician-apprenticeship',
  'esthetician-apprenticeship',
  'cosmetology-apprenticeship',
]);
export const WEEKLY_100_INSTALLMENT_CENTS = 10000;

export function installmentSchedule(slug: string, balance: number) {
  if (slug === 'barber-apprenticeship') {
    const term = BARBER_PRICING.paymentTermWeeks;
    const installment = Math.ceil(balance / term);
    const count = installment ? Math.ceil(balance / installment) : 0;
    return {
      balanceCents: balance,
      installmentCents: installment,
      installmentCount: balance ? count : 0,
      finalInstallmentCents: balance ? balance - installment * (count - 1) : 0,
      cadence: 'weekly' as const,
    };
  }
  if (WEEKLY_100_PROGRAM_SLUGS.has(slug)) {
    const installment = Math.min(WEEKLY_100_INSTALLMENT_CENTS, Math.max(0, balance));
    const count = installment ? Math.ceil(balance / installment) : 0;
    return {
      balanceCents: balance,
      installmentCents: installment,
      installmentCount: balance ? count : 0,
      finalInstallmentCents: balance ? balance - installment * (count - 1) : 0,
      cadence: 'weekly' as const,
    };
  }
  const term = 3;
  const installment = Math.ceil(balance / term);
  const count = installment ? Math.ceil(balance / installment) : 0;
  return {
    balanceCents: balance,
    installmentCents: installment,
    installmentCount: balance ? count : 0,
    finalInstallmentCents: balance ? balance - installment * (count - 1) : 0,
    cadence: 'monthly' as const,
  };
}

/** The public note for a program's installment terms, derived from the same
 * ruled shapes as installmentSchedule so no surface can quote a second schedule. */
export function programInstallmentNotes(slug: string, tuitionCents: number): string {
  if (slug === 'barber-apprenticeship') {
    return 'Start with $600 down and weekly manual invoices. A larger down payment reduces weekly payments. Final invoice is capped to the balance.';
  }
  if (WEEKLY_100_PROGRAM_SLUGS.has(slug)) {
    return 'Pay in full or a $600 deposit and $100 weekly invoices. Provider-approved BNPL is separate.';
  }
  if (slug.includes('apprenticeship')) {
    return 'Pay in full or a $600 deposit and three monthly invoices. Provider-approved BNPL is separate.';
  }
  return 'Review the remaining balance and invoice schedule before payment.';
}

/** A calendar date in Indianapolis, never a same-day Friday invoice. */
export function firstWeeklyInvoiceDate(now = new Date()): string {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: BARBER_PRICING.billingTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [year, month, day] = date.split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1, day));
  const days = (5 - target.getUTCDay() + 7) % 7 || 7;
  target.setUTCDate(target.getUTCDate() + days);
  return target.toISOString().slice(0, 10);
}
