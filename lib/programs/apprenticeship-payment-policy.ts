/**
 * Apprenticeship tuition is normally self-pay. Owner rule (Elizabeth,
 * 2026-11-28): a deposit may be asked ONLY of self-paying applicants. An
 * apprentice who declares a workforce-funding path (WIOA / WorkOne / WRG /
 * agency funding / employer sponsorship) is never rejected or rewritten to
 * self-pay at this boundary — the application is accepted and routed to
 * Admissions review, where the funding must be documented and verified
 * before enrollment activates.
 */
export function isSelfPayApprenticeship(program: string | null | undefined): boolean {
  return /apprentice/i.test(program || '');
}

export function isSelfPayPaymentMethod(value: string | null | undefined): boolean {
  const method = (value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ['self_pay', 'selfpay', 'payment_plan', 'bnpl'].includes(method);
}

export function isWorkforceFundingMethod(value: string | null | undefined): boolean {
  const method = (value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ['wioa', 'wrg', 'workone', 'work_one', 'jri', 'fssa', 'grant', 'employer', 'employer_sponsored', 'agency_funding'].includes(method);
}

/**
 * Both public forms offer a "not sure yet" funding choice. An undecided
 * apprentice has not declared a payment path at all, so intake must accept
 * the submission (it lands in Admissions review like any other intake)
 * instead of rejecting it with the funding-path error — non-apprenticeship
 * intakes already persist 'not_sure' without complaint (Phase 3.2 flag 4,
 * confirmed live 2026-12-01). The undecided value is never treated as
 * self-pay and never deposit-gated.
 */
export function isUndecidedFundingMethod(value: string | null | undefined): boolean {
  const method = (value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ['not_sure', 'unsure', 'undecided', 'not_sure_yet'].includes(method);
}

export function apprenticeshipPaymentError(program: string | null | undefined, method: string | null | undefined): string | null {
  if (!isSelfPayApprenticeship(program) || !method?.trim()) return null;
  if (isSelfPayPaymentMethod(method) || isWorkforceFundingMethod(method)) return null;
  if (isUndecidedFundingMethod(method)) return null;
  return 'Choose self-pay or a workforce funding path (WIOA, WorkOne, WRG, or employer sponsorship). Funded applications are reviewed by Admissions before enrollment.';
}
