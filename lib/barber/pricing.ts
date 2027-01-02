/**
 * Barber Apprenticeship — Absolute Pricing Authority
 *
 * POLICY (immutable):
 *   Tuition is fixed at $4,980. Transfer hours NEVER affect price.
 *   Only custom_setup_fee is user-selectable, and it is server-clamped here.
 *   No other file may define or derive barber tuition amounts.
 *
 * Program/course IDs — single source of truth.
 *   Do not hardcode these UUIDs in checkout routes or page components.
 *   Import BARBER_PROGRAM_ID and BARBER_COURSE_ID from here instead.
 *
 * If this policy changes, update:
 *   - The barber billing flows (QuickBooks/PayPal checkout under
 *     apps/marketing/app/api/barber/ and lib/billing/)
 *   - Email templates in app/api/barber/webhook/route.ts
 *   - Cron email in app/api/cron/barber-billing/route.ts
 *   - lib/barber/suspension.ts (policy comment)
 * (Stripe session routes named here previously were removed with the
 * Stripe retirement, Dec 24, 2026.)
 */

/** Full program tuition in cents. Never derived from hours, ratios, or client input. */
/** Barber Apprenticeship program_id in the programs table */
export const BARBER_PROGRAM_ID = '5ff21fcb-1968-41fd-99d3-37d69a31bd5c';

/** Barber Apprenticeship course_id in the courses/training_courses table */
export const BARBER_COURSE_ID = '3fb5ce19-1cde-434c-a8c6-f138d7d7aa17';

export const TUITION_CENTS = 498000; // $4,980

/** Full program tuition in dollars. */
export const TUITION_DOLLARS = 4980;

/**
 * Minimum down payment in cents.
 * Override via BARBER_MIN_SETUP_FEE_DOLLARS env var (e.g. "750" for $750).
 * Must be between $100 and full tuition. Falls back to $600 if not set or invalid.
 */
export const MIN_SETUP_FEE_CENTS = (() => {
  const override = process.env.BARBER_MIN_SETUP_FEE_DOLLARS;
  if (override) {
    const parsed = Math.round(parseFloat(override) * 100);
    if (!isNaN(parsed) && parsed >= 10000 && parsed <= 498000) return parsed;
  }
  return 60000; // $600 default
})();

/** Payment term — fixed at 54 weekly invoices. */
export const PAYMENT_TERM_WEEKS = 54;

/** Total program hours required. Used for duration display only — not pricing. */
export const TOTAL_HOURS_REQUIRED = 2000;

/**
 * Clamp a user-provided setup fee to the allowed range.
 * This is the ONLY place where a user-influenced value touches pricing.
 * Input is in dollars. Returns cents.
 */
export function clampSetupFeeCents(inputDollars: number): number {
  const cents = Math.round(inputDollars * 100);
  if (isNaN(cents)) return MIN_SETUP_FEE_CENTS;
  return Math.min(TUITION_CENTS, Math.max(MIN_SETUP_FEE_CENTS, cents));
}

/**
 * Compute weekly payment in cents given a down payment in dollars.
 * Transfer hours do not affect this calculation.
 */
export function weeklyPaymentCents(downPaymentDollars: number): number {
  const downCents = Math.round(Math.min(TUITION_CENTS, Math.max(0, downPaymentDollars * 100)));
  const remaining = Math.max(0, TUITION_CENTS - downCents);
  if (remaining === 0) return 0;
  return Math.ceil(remaining / PAYMENT_TERM_WEEKS);
}

/**
 * List price for Barber Apprenticeship in cents.
 * This is the total price shown on marketing pages and store listings.
 */
export const LIST_PRICE_CENTS = 600000; // $6,000

/**
 * Pay-in-full discount price in cents.
 * This is the discounted price shown on marketing pages and store listings.
 */
export const PAY_IN_FULL_DISCOUNT_CENTS = 498000; // $4,980

/**
 * Remaining hours for display only — never used in pricing.
 * @param transferHoursClaimed — unverified student-reported hours
 */
export function remainingHoursDisplay(transferHoursClaimed: number): number {
  return Math.max(0, TOTAL_HOURS_REQUIRED - Math.max(0, transferHoursClaimed));
}
