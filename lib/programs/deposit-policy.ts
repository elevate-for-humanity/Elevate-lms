import { BARBER_PRICING } from '@/lib/programs/pricing';

/**
 * Canonical minimum-deposit resolver used by public pricing and checkout.
 *
 * Program-specific legal/business rules belong in their source-of-truth pricing
 * module. Generic programs may use an explicitly configured deposit; only when
 * neither exists do we use the generic 10%/$100 floor.
 */
export function getMinimumDepositCents({
  slug,
  tuitionCents,
  configuredDepositCents = 0,
}: {
  slug: string;
  tuitionCents: number;
  configuredDepositCents?: number;
}): number {
  const safeTuition = Math.max(0, Math.round(tuitionCents));
  if (!safeTuition) return 0;

  if (slug === 'barber-apprenticeship') {
    const barberMinimum = Math.round(BARBER_PRICING.minDownPayment * 100);
    return Math.min(safeTuition, Math.max(barberMinimum, Math.round(configuredDepositCents || 0)));
  }

  const configured = Math.max(0, Math.round(configuredDepositCents || 0));
  if (configured > 0) return Math.min(safeTuition, configured);

  return Math.min(safeTuition, Math.max(10000, Math.round(safeTuition * 0.1)));
}

/**
 * Owner ruling, Dec 27, 2026: CNA self-pay is a $550 deposit on the $2,200
 * tuition, followed by three monthly payments of $550 (the installment
 * shape lives in lib/programs/installment-terms.ts). The deposit is ruled
 * explicitly here so a future change to the generic quarter rule below
 * can never silently move CNA's terms.
 */
export const CNA_DEPOSIT_CENTS = 55000;
export const CNA_PROGRAM_SLUGS: ReadonlySet<string> = new Set(['cna', 'cna-certification']);

/** Standard apprenticeship deposit is $600; only a validated deposit coupon can reduce it. */
export function getInitialProgramInvoiceCents(slug: string, tuitionCents: number): number {
  if (CNA_PROGRAM_SLUGS.has(slug))
    return Math.min(Math.max(0, tuitionCents), CNA_DEPOSIT_CENTS);
  return /apprentice/i.test(slug)
    ? Math.min(Math.max(0, tuitionCents), 60000)
    : Math.ceil(tuitionCents / 4);
}
