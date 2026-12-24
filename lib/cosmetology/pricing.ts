/**
 * Cosmetology Apprenticeship — Canonical Pricing Constants
 *
 * POLICY (owner ruling, Dec 24, 2026): Tuition is fixed at $6,000 with a
 * $600 deposit + $100/week self-pay structure. The tuition figure itself is
 * sourced from the single catalog (lib/programs/program-pricing.ts) so this
 * file cannot drift from it. Self-pay deposits must respect the same
 * published minimum as the program_pricing table. Server checkout remains
 * the authoritative enforcement point.
 */

import { PROGRAM_PRICING } from '@/lib/programs/program-pricing';

export const COSMETOLOGY_PROGRAM_ID = '0661bc6d-c748-4655-b11b-6d418a4ace4a';
export const COSMETOLOGY_COURSE_ID = '9ca9fb50-7119-46ea-ab81-9b0193c29c31';

export const TUITION_DOLLARS = PROGRAM_PRICING['cosmetology-apprenticeship'].fullPrice ?? 6000;
export const TUITION_CENTS = TUITION_DOLLARS * 100;

// $600 deposit, then $100/week: (6000 - 600) / 100 = 54 weekly payments.
export const PAYMENT_TERM_WEEKS = 54;
export const TOTAL_HOURS_REQUIRED = 1500;

export const MIN_SETUP_FEE_CENTS = 60000; // $600 canonical minimum
export const MAX_SETUP_FEE_CENTS = TUITION_CENTS;

export function clampSetupFeeCents(inputDollars: number): number {
  const cents = Math.round(inputDollars * 100);
  return Math.min(TUITION_CENTS, Math.max(MIN_SETUP_FEE_CENTS, cents));
}

export function weeklyPaymentCents(downPaymentDollars: number): number {
  const downCents = Math.round(
    Math.min(TUITION_CENTS, Math.max(MIN_SETUP_FEE_CENTS, downPaymentDollars * 100)),
  );
  const remaining = Math.max(0, TUITION_CENTS - downCents);
  if (remaining === 0) return 0;
  return Math.ceil(remaining / PAYMENT_TERM_WEEKS);
}
