/**
 * Identity tracking for apprenticeship timeclock access.
 *
 * Owner policy (Dec 7, 2026): identity verification does NOT gate clock-in
 * at all. An earlier step the same day removed the selfie photo from the
 * gate; the owner then removed the gate entirely — "There does not have to
 * be a gate there." No identity state — no documents on file, documents
 * still pending, an incomplete ID package — can make an apprentice
 * ineligible to clock in. `evaluateIdentityClockEligibility` therefore
 * always returns `eligible: true`.
 *
 * Identity is still REPORTED, never gating: the result describes what is on
 * file (`basis`) and what is still outstanding (`identityDocumentsOutstanding`
 * for the government ID document itself, `selfieOutstanding` for the photo)
 * so the apprentice and staff keep seeing the follow-up items — the same
 * treatment the photo requirement received in onboarding progression,
 * enrollment approval, and course-access grants. Nothing here marks
 * anything verified; only the gate is gone.
 *
 * The enforcement timestamp survives only as a cohort label: apprentices
 * created before it are reported under the transition-cohort basis, exactly
 * as their access was grandfathered under the old policy.
 */
export const IDENTITY_TIMECLOCK_ENFORCEMENT_AT = '2026-09-07T00:00:00.000Z';

type IdentityDocument = {
  document_type?: string | null;
  status?: string | null;
  verification_status?: string | null;
  verified?: boolean | null;
  verified_by?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type IdentityClockEligibility = {
  /** Always true — identity state never blocks clock-in (owner policy). */
  eligible: boolean;
  basis: 'transition_cohort' | 'secure_identity_verified' | 'identity_documents_on_file' | 'identity_outstanding';
  /**
   * True when no approved selfie is on file for an apprentice who is
   * evaluated under the secure-identity path. Tracked for staff follow-up
   * only — it never affects `eligible`.
   */
  selfieOutstanding: boolean;
  /**
   * True when the approved government ID package is not on file for an
   * apprentice evaluated under the secure-identity path — neither an
   * approved enrollment ID document (`government_id` / `identity`) nor
   * the photo-ID package (front, plus back or a passport). Tracked for
   * staff follow-up only — it never affects `eligible`.
   */
  identityDocumentsOutstanding: boolean;
};

const accepted = (document: IdentityDocument) => {
  const states = [document.status, document.verification_status]
    .map((value) => String(value || '').toLowerCase());
  return document.verified === true || states.some((state) => state === 'approved' || state === 'verified');
};

export function evaluateIdentityClockEligibility(
  apprenticeCreatedAt: string | null | undefined,
  documents: IdentityDocument[],
  providerVerified = false,
): IdentityClockEligibility {
  if (
    apprenticeCreatedAt &&
    new Date(apprenticeCreatedAt).getTime() < new Date(IDENTITY_TIMECLOCK_ENFORCEMENT_AT).getTime()
  ) {
    return {
      eligible: true,
      basis: 'transition_cohort',
      selfieOutstanding: false,
      identityDocumentsOutstanding: false,
    };
  }

  if (providerVerified) {
    return {
      eligible: true,
      basis: 'secure_identity_verified',
      selfieOutstanding: false,
      identityDocumentsOutstanding: false,
    };
  }

  // The government ID also reaches this report keyed as the enrollment
  // requirement type — `government_id`, or `identity` (the two keys
  // enrollment_requirements rows use; see
  // lib/apprenticeship/document-checklist.ts). One approved document under
  // those keys IS the government ID on file: that requirement is a single
  // document with no front/back parts. Counting only `photo_id` reported
  // such apprentices as missing an ID they had already provided and had
  // approved (over-blocking audit, Dec 9, 2026). Reporting only — this
  // never changes `eligible`, which is always true.
  const isGovernmentId = (document: IdentityDocument) =>
    document.document_type === 'government_id' || document.document_type === 'identity';
  const hasApprovedIdDocument = documents.some(document => isGovernmentId(document) && accepted(document));

  const approvedIdentityParts = new Set(
    documents
      .filter((document) => document.document_type === 'photo_id' && accepted(document))
      .map((document) => String(document.metadata?.identity_part || '').toLowerCase())
      .filter(Boolean),
  );

  const hasFront = approvedIdentityParts.has('front');
  const hasSelfie = approvedIdentityParts.has('selfie');
  const hasBack = approvedIdentityParts.has('back');
  const passport = documents.some(
    (document) =>
      document.document_type === 'photo_id' &&
      accepted(document) &&
      String(document.metadata?.id_type || '').toLowerCase() === 'passport',
  );

  // The government ID document itself (front + back, or a passport) decides
  // only whether the identity package reads complete. Complete or not, the
  // apprentice can clock in — the outstanding state is reported for
  // follow-up via `identityDocumentsOutstanding`, never enforced.
  const idPackageComplete = hasApprovedIdDocument || (hasFront && (passport || hasBack));

  // A successful upload can be auto-approved. Only explicit reviewer
  // attribution (or the independent provider check above) proves verification.
  const reviewedParts = documents.filter(document => Boolean(document.verified_by) && accepted(document));
  const reviewedPhotos = reviewedParts.filter(document => document.document_type === 'photo_id');
  const hasReviewedFront = reviewedPhotos.some(document => document.metadata?.identity_part === 'front');
  const hasReviewedBackOrPassport = reviewedPhotos.some(document =>
    document.metadata?.identity_part === 'back' ||
    (document.metadata?.identity_part === 'front' && document.metadata?.id_type === 'passport')
  );
  const verified = reviewedParts.some(isGovernmentId) || (hasReviewedFront && hasReviewedBackOrPassport);

  return {
    eligible: true,
    basis: verified ? 'secure_identity_verified' : idPackageComplete ? 'identity_documents_on_file' : 'identity_outstanding',
    selfieOutstanding: !hasSelfie,
    identityDocumentsOutstanding: !idPackageComplete,
  };
}
