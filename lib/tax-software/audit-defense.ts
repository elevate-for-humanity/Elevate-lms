/**
 * Audit Defense — the customer-facing product (Dec 27, 2026).
 *
 * The parity census (supersonic-gap-fill-20261227.md) found the audit TRAIL
 * complete and proven (tax_return_events), but no audit-defense PRODUCT:
 * the only trace was a lead-intake category (`service_type='audit_protection'`
 * in the sfc_leads migration) — a marketing label, never an offering.
 *
 * This module is the product definition. PRICE IS THE OWNER'S RULING:
 * `priceCents` stays null and `salesActive` stays false until the owner
 * sets a price. The machinery below (enrollment, terms, claim intake) is
 * fully wired; an enrollment taken today is recorded as
 * `reserved_unpriced` — a reservation on the return, never a charge.
 * No code path in this feature may invent or imply a price.
 */

export const AUDIT_DEFENSE_PRODUCT = {
  code: 'AUDIT_DEFENSE',
  name: 'Audit Defense',
  provider: 'Supersonic Fast Cash',
  /** Owner input. Null = not priced yet; enrollment is reservation-only. */
  priceCents: null as number | null,
  /** Owner input. False until the owner activates sales at a ruled price. */
  salesActive: false,
  taxYear: 2026,
} as const;

/** What the product covers, shown to the customer verbatim at enrollment. */
export const AUDIT_DEFENSE_COVERAGE = [
  'A named preparer from this office responds to IRS or state notices about the covered return.',
  'Notice review: we read the notice with you and explain, in plain language, what the agency is asking and by when.',
  'Response drafting: we prepare the written response and the supporting documents from your return file and audit trail.',
  'Representation at the correspondence stage: we communicate with the agency about the covered return under a signed power of attorney (Form 2848) where required.',
  'Deadline tracking: response deadlines from the notice are recorded on your claim and worked in order.',
] as const;

/** What it never covers — stated up front so the product cannot oversell. */
export const AUDIT_DEFENSE_EXCLUSIONS = [
  'It is not insurance and does not pay any tax, penalty, or interest the agency assesses.',
  'It does not cover returns prepared by another firm, or income that was not reported to this office.',
  'Court proceedings and criminal matters are outside this product.',
  'Coverage applies to the enrolled tax year return only.',
] as const;

export const AUDIT_DEFENSE_ENROLLMENT_STATUSES = [
  'reserved_unpriced',
  'active',
  'declined',
  'cancelled',
] as const;
export type AuditDefenseEnrollmentStatus =
  (typeof AUDIT_DEFENSE_ENROLLMENT_STATUSES)[number];

/**
 * The enrollment status a new enrollment gets under the current product
 * configuration. Until the owner prices and activates the product, every
 * enrollment is a reservation — this is the single place that rule lives.
 */
export function initialEnrollmentStatus(): AuditDefenseEnrollmentStatus {
  return AUDIT_DEFENSE_PRODUCT.salesActive && AUDIT_DEFENSE_PRODUCT.priceCents !== null
    ? 'active'
    : 'reserved_unpriced';
}

export const AUDIT_DEFENSE_NOTICE_TYPES = [
  'examination',
  'cp_notice',
  'notice_of_deficiency',
  'penalty_notice',
  'other',
] as const;
export type AuditDefenseNoticeType = (typeof AUDIT_DEFENSE_NOTICE_TYPES)[number];

export const AUDIT_DEFENSE_NOTICE_LABELS: Record<AuditDefenseNoticeType, string> = {
  examination: 'Examination / audit letter',
  cp_notice: 'CP notice (balance, math error, or proposed change)',
  notice_of_deficiency: 'Notice of deficiency (90-day letter)',
  penalty_notice: 'Penalty notice',
  other: 'Another IRS or state notice',
};

export const AUDIT_DEFENSE_CLAIM_STATUSES = [
  'received',
  'in_review',
  'responded',
  'closed',
] as const;
export type AuditDefenseClaimStatus = (typeof AUDIT_DEFENSE_CLAIM_STATUSES)[number];

export function isNoticeType(value: unknown): value is AuditDefenseNoticeType {
  return (
    typeof value === 'string' &&
    (AUDIT_DEFENSE_NOTICE_TYPES as readonly string[]).includes(value)
  );
}

export function isClaimStatus(value: unknown): value is AuditDefenseClaimStatus {
  return (
    typeof value === 'string' &&
    (AUDIT_DEFENSE_CLAIM_STATUSES as readonly string[]).includes(value)
  );
}

/** Validate a claim intake submission. Returns the cleaned claim or an error. */
export function validateAuditDefenseClaim(input: {
  noticeType: unknown;
  noticeDate: unknown;
  description: unknown;
}): { noticeType: AuditDefenseNoticeType; noticeDate: string; description: string } | { error: string } {
  if (!isNoticeType(input.noticeType)) {
    return { error: 'Choose the kind of notice you received.' };
  }
  const noticeDate = typeof input.noticeDate === 'string' ? input.noticeDate.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(noticeDate) || Number.isNaN(Date.parse(noticeDate))) {
    return { error: 'Enter the date printed on the notice (YYYY-MM-DD).' };
  }
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length < 10) {
    return { error: 'Tell us, in a sentence or two, what the notice says.' };
  }
  if (description.length > 4000) {
    return { error: 'Keep the description under 4,000 characters; the office will ask for the full notice.' };
  }
  return { noticeType: input.noticeType, noticeDate, description };
}
