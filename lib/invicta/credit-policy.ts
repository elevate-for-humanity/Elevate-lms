/**
 * Invicta credit policy — the metering rules for studio work.
 *
 * Grounding (Invicta implementation plan, Dec 23, 2026): a credit has a
 * $1 face value and a standard autonomous job costs 2 credits. The free
 * tier anchor is 25 credits; the Invicta free trial mirrors the platform's
 * proven 14-day app-trial window and grants those 25 credits through the
 * ledger-writing trial wallet RPC — never as a bare balance.
 */

export const INVICTA_TRIAL = {
  days: 14,
  credits: 25,
} as const;

export const INVICTA_CREDIT_COSTS = {
  /** One PARIS-led autonomous studio job (plan creation + execution). */
  studio_job: 2,
} as const;

export type InvictaCreditOperation = keyof typeof INVICTA_CREDIT_COSTS;
