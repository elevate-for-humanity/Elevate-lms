const BEAUTY_APPRENTICESHIPS = new Set([
  'barber-apprenticeship',
  'cosmetology-apprenticeship',
  'esthetician-apprenticeship',
  'nail-technician-apprenticeship',
]);

const BEAUTY_UNRELATED_DOCUMENTS = new Set([
  'social_security_card', 'ssn_card',
  'drug_screen', 'drug_test', 'drug_screening',
  'background_check', 'cpr_card', 'immunizations', 'physical', 'physical_exam',
]);

export type DocumentChecklistScope = {
  programSlug?: string | null;
  fundingDocumentsApply?: boolean;
};

export function isBeautyApprenticeship(programSlug: unknown) {
  return BEAUTY_APPRENTICESHIPS.has(String(programSlug || '').trim().toLowerCase());
}

export function learnerDocumentApplies(documentType: unknown, scope: DocumentChecklistScope) {
  const type = String(documentType || '').trim().toLowerCase();
  return type !== 'itin_documentation' &&
    !(isBeautyApprenticeship(scope.programSlug) && BEAUTY_UNRELATED_DOCUMENTS.has(type)) &&
    (scope.fundingDocumentsApply !== false || !isFundingFamilyDocumentType(type));
}

export function scopeApprenticeUploadTypes<
  T extends { document_type?: string | null; is_required?: boolean | null },
>(requirements: T[], scope: DocumentChecklistScope) {
  return requirements
    .filter((item) => isLearnerUploadRequirement(item) && learnerDocumentApplies(item.document_type, scope))
    .map((item) => isConditionalDocumentType(item.document_type) ? { ...item, is_required: false } : item);
}

/** Shared read-only checklist for the apprentice home, records and Documents page. */
export function isLearnerUploadRequirement(item: { document_type?: string | null }) {
  return !['apprenticeship_agreement', 'employer_verification', 'offer_letter'].includes(
    String(item.document_type || '').toLowerCase(),
  );
}

/**
 * Funding-family document types: agency paperwork (ITA/voucher, funding
 * authorization, income verification, eligibility). These belong to a
 * workforce/agency funding path only — a self-pay or paid-in-full learner
 * must never be asked for them (dashboard scoping fix, 2026-12-02). This
 * is the single shared set: the learner workspace filter and the
 * data-repair migration use the same values.
 */
export const FUNDING_FAMILY_DOCUMENT_TYPES = [
  'funding',
  'wioa_funding',
  'ita_funding',
  'ita_voucher',
  'voucher',
  'funding_authorization',
  'income_verification',
  'proof_of_income',
  'eligibility',
] as const;

export function isFundingFamilyDocumentType(documentType: unknown): boolean {
  return (FUNDING_FAMILY_DOCUMENT_TYPES as readonly string[]).includes(
    String(documentType || '').trim().toLowerCase(),
  );
}

/**
 * Conditional document types: the requirement only exists when its
 * condition holds. Transfer documentation is only relevant to a transfer
 * claim. Legacy ITIN records may exist in document history. The
 * checklist has no way to evaluate the condition, so absent conditional
 * records are omitted and submitted evidence remains in optional history —
 * previously they were demanded unconditionally, including from learners
 * who by definition do not have the document (dashboard scoping fix,
 * 2026-12-02).
 */
export const CONDITIONAL_DOCUMENT_TYPES = [
  'itin_documentation',
  'transfer_hours_documentation',
] as const;

export function isConditionalDocumentType(documentType: unknown): boolean {
  return (CONDITIONAL_DOCUMENT_TYPES as readonly string[]).includes(
    String(documentType || '').trim().toLowerCase(),
  );
}

export function isApprovedApprenticeDocument(doc: {
  verification_status?: string | null;
  status?: string | null;
}) {
  return ['approved', 'verified', 'accepted'].includes(
    String(doc.verification_status || doc.status || '').toLowerCase(),
  );
}

export function apprenticeDocumentChecklist<
  R extends { document_type?: string | null; is_required?: boolean | null },
  D extends {
    document_type?: string | null;
    verification_status?: string | null;
    status?: string | null;
  },
>(
  requirements: R[],
  documents: D[],
  agreementSigned: boolean,
  scope?: DocumentChecklistScope,
) {
  const uploads = requirements.filter(
    (item) =>
      isLearnerUploadRequirement(item) &&
      // Funding-family paperwork renders/counts only for learners whose
      // agency funding actually applies (scope resolved from the
      // enrollment's funding/payment state by the caller).
      (scope?.fundingDocumentsApply !== false || !isFundingFamilyDocumentType(item.document_type)),
  );
  const rows = uploads.map((requirement) => {
    const required = Boolean(requirement.is_required) &&
      !isConditionalDocumentType(requirement.document_type) &&
      (!scope?.programSlug || learnerDocumentApplies(requirement.document_type, scope));
    const matching = documents.filter((doc) => doc.document_type === requirement.document_type);
    // Approved evidence is immutable in the upload API. A later pending copy
    // must not hide the accepted evidence or ask the learner to replace it.
    const document = matching.find(isApprovedApprenticeDocument) || matching[0];
    const raw = String(
      document?.verification_status || document?.status || 'missing',
    ).toLowerCase();
    const status =
      document && isApprovedApprenticeDocument(document)
        ? 'complete'
        : raw === 'pending'
          ? 'pending'
          : raw === 'rejected'
            ? 'rejected'
            : required ? 'missing' : 'optional';
    return { requirement, document, status, required };
  });
  // Conditional items (ITIN / transfer hours) never become generic
  // onboarding tasks. The enrollment verifier handles actual transfer claims.
  const required = rows.filter((row) => row.required);
  const requiredCount = required.length + 1;
  const missingCount =
    required.filter(({ status }) => status !== 'complete').length + (agreementSigned ? 0 : 1);
  return {
    // Only required uploads are onboarding tasks. Optional records remain
    // available as submitted history, never as an unsolicited missing task.
    rows: required,
    submittedOptionalRows: rows.filter(
      ({ required, document }) => !required && Boolean(document),
    ),
    requiredCount,
    missingCount,
    completeCount: requiredCount - missingCount,
    configured: requirements.length > 0,
  };
}

/**
 * Photo requirement types: the government-issued photo ID / identity /
 * selfie item, under every key it appears with (enrollment_requirements
 * rows key on `government_id` or `identity`; identity-verification
 * documents key on `photo_id` / `selfie`).
 *
 * Owner policy (Dec 7, 2026): the photo is still REQUESTED and collected,
 * and staff can still see who has not provided one — but a missing or
 * unverified photo must never gate a student's progression. The student
 * can complete onboarding, sign agreements, and receive course access
 * while the photo is outstanding; it stays visible as an outstanding
 * to-do for the student and a follow-up item for staff. It is never
 * silently marked verified — it simply stops blocking.
 */
export const PHOTO_REQUIREMENT_TYPES = [
  'government_id',
  'identity',
  'photo_id',
  'selfie',
] as const;

export function isPhotoRequirementType(documentType: unknown): boolean {
  return (PHOTO_REQUIREMENT_TYPES as readonly string[]).includes(
    String(documentType || '').trim().toLowerCase(),
  );
}

/**
 * True when a requirement/document row gates student progression.
 * Every requirement gates exactly as before EXCEPT the photo item,
 * which is tracked but non-blocking (owner policy, Dec 7, 2026).
 */
export function requirementGatesProgression(row: {
  requirement_type?: string | null;
  document_type?: string | null;
}): boolean {
  return !isPhotoRequirementType(row.requirement_type ?? row.document_type);
}
