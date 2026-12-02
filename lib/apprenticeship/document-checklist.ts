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
  'eligibility',
] as const;

export function isFundingFamilyDocumentType(documentType: unknown): boolean {
  return (FUNDING_FAMILY_DOCUMENT_TYPES as readonly string[]).includes(
    String(documentType || '').trim().toLowerCase(),
  );
}

/**
 * Conditional document types: the requirement only exists when its
 * condition holds (ITIN documentation only when the learner has no SSN;
 * transfer-hours documentation only when claiming transfer hours). The
 * checklist has no way to evaluate the condition, so these may render as
 * informational rows but must NEVER count toward the missing total —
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
  scope?: { fundingDocumentsApply?: boolean },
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
    const required = Boolean(requirement.is_required) && !isConditionalDocumentType(requirement.document_type);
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
  // Conditional items (ITIN / transfer hours) stay visible as rows but
  // never count as required, so they can never hold a learner back.
  const required = rows.filter((row) => row.required);
  const requiredCount = required.length + 1;
  const missingCount =
    required.filter(({ status }) => status !== 'complete').length + (agreementSigned ? 0 : 1);
  return {
    // Only required uploads are onboarding tasks. Optional records remain
    // available as submitted history, never as an unsolicited missing task.
    rows: required,
    submittedOptionalRows: rows.filter(
      ({ requirement, document }) => !requirement.is_required && Boolean(document),
    ),
    requiredCount,
    missingCount,
    completeCount: requiredCount - missingCount,
    configured: requirements.length > 0,
  };
}
