import { resolveCanonicalSlug } from '@/lib/programs/slug';

/**
 * Beauty apprenticeship programs are self-pay only (owner rule, Elizabeth,
 * 2026-12-04). WIOA / WorkOne / Workforce Ready Grant funding is not
 * available for barber, cosmetology, esthetician, or nail technician
 * apprenticeships — applicants must self-pay. Other programs keep whatever
 * funding paths apply to them.
 *
 * This is the single source of truth for that rule. It is used by:
 * - lib/programs/apprenticeship-payment-policy.ts (server-side application
 *   boundary — the enforcement point for /api/applications and every caller
 *   that forwards to it, including PARIS and enrollment-v2)
 * - lib/paris/admissions/interview-engine.ts (PARIS interview funding options)
 * - apps/marketing/app/apply/student/StudentApplicationForm.tsx (standard form)
 * - apps/marketing/app/apply/student/form/page.tsx (funded-path gate)
 *
 * Program data already agrees: the four beauty program files carry
 * fundingOptions: ['self_pay'] and wioa_eligible: false, and the strict
 * funding registry (lib/programs/funding-registry.ts) does not list them as
 * workforce-funded. Those layers describe the programs; this module is what
 * stops a WIOA/WorkOne application for them from being created.
 */

export const BEAUTY_SELF_PAY_PROGRAM_SLUGS = [
  'barber-apprenticeship',
  'cosmetology-apprenticeship',
  'esthetician-apprenticeship',
  'nail-technician-apprenticeship',
] as const;

export type BeautySelfPayProgramSlug = (typeof BEAUTY_SELF_PAY_PROGRAM_SLUGS)[number];

const BEAUTY_SELF_PAY_PROGRAM_SET = new Set<string>(BEAUTY_SELF_PAY_PROGRAM_SLUGS);

export function isBeautySelfPayOnlyProgram(program: string | null | undefined): boolean {
  if (!program?.trim()) return false;
  return BEAUTY_SELF_PAY_PROGRAM_SET.has(resolveCanonicalSlug(program));
}

/** WIOA / WorkOne / Workforce Ready Grant funding types (all route through WorkOne). */
const WORKFORCE_FUNDING_TYPES = new Set(['wioa', 'wrg', 'workone', 'work_one']);

export function isWorkforceFundingType(funding: string | null | undefined): boolean {
  const normalized = (funding || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return WORKFORCE_FUNDING_TYPES.has(normalized);
}

/**
 * True when the funding path is workforce funding for a self-pay-only beauty
 * program — the combination that must never be offered or accepted.
 */
export function isBlockedBeautyWorkforceFunding(
  program: string | null | undefined,
  funding: string | null | undefined,
): boolean {
  return isBeautySelfPayOnlyProgram(program) && isWorkforceFundingType(funding);
}
