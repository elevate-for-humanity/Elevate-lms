/**
 * ONE shared source for the funding/payment options an applicant may be
 * OFFERED, filtered by each program's funding rules.
 *
 * Owner rule (Elizabeth, Dec 4, 2026): beauty programs — Barber,
 * Cosmetology, Esthetician, Nail — are SELF-PAY ONLY and must never be
 * offered WIOA/WorkOne or Workforce Ready Grant options. Site doctrine
 * (lib/programs/funding-visibility.ts) generalizes this: public workforce
 * funding may be offered only for programs in the strict verified registry
 * (lib/programs/funding-registry.ts), per-program and per-source (CDL and
 * HVAC are each ETPL-, WIOA- and WRG-verified in the regulatory record).
 *
 * Before this module, every application surface hard-coded its own full
 * list — the standard form, the PARIS interview, the per-program
 * request-info forms, and the /enroll funding gate all offered WIOA + WRG
 * for Barber. Surfaces must now derive their options here. Value
 * vocabularies differ per surface (self_pay vs self-pay, employer vs
 * employer_sponsored, …); each surface passes its own option list and this
 * module filters it, so labels and values stay local while the RULE is
 * shared.
 */

import { getEnchantedHeartsProgram } from '@/lib/partners/enchanted-hearts';
import { getVerifiedProgramFunding } from '@/lib/programs/funding-registry';

/** Funding values that are public workforce/agency funding (never self-pay). */
const WORKFORCE_FUNDING_VALUES = new Set([
  'wioa',
  'wrg',
  'workforce-ready-grant',
  'workforce_ready_grant',
  'jri',
  'fssa',
  'workone',
  'work_one',
  'vr',
]);

export function isWorkforceFundingValue(value: string | null | undefined): boolean {
  return WORKFORCE_FUNDING_VALUES.has((value || '').trim().toLowerCase());
}

/** Whether a specific workforce source may be offered for a program. */
export function workforceSourceOfferedFor(
  slug: string | null | undefined,
  value: string,
): boolean {
  if (!slug) return false;
  const verified = getVerifiedProgramFunding(slug);
  if (!verified) return false;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'wioa' || normalized === 'workone' || normalized === 'work_one') {
    return verified.wioaEligible === true;
  }
  if (normalized === 'wrg' || normalized === 'workforce-ready-grant' || normalized === 'workforce_ready_grant') {
    return verified.wrgEligible === true;
  }
  // Other agency paths (JRI, FSSA, VR) are offered only for programs in the
  // verified workforce registry at all.
  return verified.etplListedFor2Exclusive === true && (verified.wioaEligible || verified.wrgEligible);
}

/** Whether ANY workforce funding option may be offered for a program. */
export function workforceFundingOfferedFor(slug: string | null | undefined): boolean {
  if (!slug) return false;
  const verified = getVerifiedProgramFunding(slug);
  return Boolean(
    verified?.etplListedFor2Exclusive && (verified.wioaEligible || verified.wrgEligible),
  );
}

export function enrollmentFundingSource(slug: string, path: string, declared?: string | null): string | null {
  if (path === 'partner') return getEnchantedHeartsProgram(slug) ? 'agency_funding' : null;
  if (path === 'employer') return 'employer_sponsored';
  if (path !== 'funded' || !workforceFundingOfferedFor(slug)) return null;
  const preferred = declared === 'workone' ? 'wioa' : declared;
  if (preferred && ['wioa', 'wrg', 'jri'].includes(preferred) && workforceSourceOfferedFor(slug, preferred)) return preferred;
  return workforceSourceOfferedFor(slug, 'wioa') ? 'wioa' : 'wrg';
}

/**
 * Filter a surface's own option list down to what may be offered for the
 * selected program. Non-workforce options (self-pay, payment plan,
 * employer, not sure) always remain.
 */
export function fundingOptionsForProgram<T extends { value: string }>(
  slug: string | null | undefined,
  options: readonly T[],
): T[] {
  return options.filter(
    (option) => option.value === 'agency_funding'
      ? Boolean(slug && getEnchantedHeartsProgram(slug))
      : !isWorkforceFundingValue(option.value) || workforceSourceOfferedFor(slug, option.value),
  );
}

const FUNDING_SOURCE_LABELS: Record<string, string> = {
  agency_funding: 'Healthcare partner sponsorship review',
  self_pay: 'Self-pay / Payment plan',
  'self-pay': 'Self-pay (out of pocket)',
  selfpay: 'Self-pay',
  payment_plan: 'Payment plan',
  'payment-plan': 'Self-pay with payment plan',
  wioa: 'WIOA / WorkOne funding',
  workone: 'WIOA / WorkOne funding',
  wrg: 'Workforce Ready Grant',
  'workforce-ready-grant': 'Workforce Ready Grant',
  jri: 'Job Ready Indy / Reentry funding',
  fssa: 'FSSA (Family & Social Services)',
  employer: 'Employer sponsorship',
  employer_sponsored: 'Employer sponsored',
  'employer-sponsored': 'Employer sponsored',
  not_sure: 'Not sure yet',
  'not-sure': 'Not sure — need guidance',
  unsure: 'Not sure yet',
};

/** Human label for a stored funding value — applicants must never see raw slugs like "wioa". */
export function fundingSourceLabel(value: string | null | undefined): string {
  const key = (value || '').trim().toLowerCase();
  if (!key) return 'Not selected';
  return (
    FUNDING_SOURCE_LABELS[key] ??
    key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
  );
}
