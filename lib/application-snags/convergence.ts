/**
 * APPLICATION SNAGS — convergence classifier (pure core, no I/O).
 *
 * One classifier for all four applicant roles (learner, apprentice,
 * host shop, program holder). Callers (the reconciler cron) gather facts
 * from source tables and pass them here; this module decides, per subject,
 * what is blocking progress, who owns the next step
 * (applicant | staff | system), how old the stall is, and whether the
 * system can repair it itself in the same run.
 *
 * Standing principles (Elizabeth):
 *  - No hard blockers. A snag never gates a student: `gatesStudent` is
 *    always false, and unknown/missing facts fail safe to an advisory,
 *    system-owned snag with no repair intent — never a gate, never a guess.
 *  - Validations guide; the owner can override with an audit note. Nothing
 *    here overrides a human decision: repairs are forward-only projections
 *    of evidence that already exists (mirroring triggers
 *    20261208191500 materialize + 20261208191600 document sync).
 *  - Documents auto-approve when present (2026-11-26). An approved
 *    document whose requirement row is not verified is system divergence,
 *    repaired in the same run — the student is never sent back to
 *    "submit required documents" for evidence already on file.
 *  - Root causes route to PARIS: system divergence surfaces immediately,
 *    staff-owned stalls after 48h, applicant-owned after 72h
 *    (see shouldSurface). The cron aggregates by blocker+owner.
 *
 * Fact convention: `undefined` means UNKNOWN (the caller could not read
 * it); `null` means KNOWN-ABSENT. The distinction is load-bearing — only
 * known-absent facts can produce a repair intent or a non-advisory snag.
 */

export type SnagRole = 'learner' | 'apprentice' | 'host_shop' | 'program_holder';
export type SnagOwner = 'applicant' | 'staff' | 'system';
export type SnagSeverity = 'advisory' | 'attention' | 'blocked';

export type SnagBlocker =
  | 'unknown_facts'
  | 'missing_requirement_rows'
  | 'approved_document_not_projected'
  | 'submitted_document_not_projected'
  | 'documents_submitted_stamp_missing'
  | 'documents_outstanding'
  | 'document_review_pending'
  | 'host_shop_user_link_missing'
  | 'host_shop_approval_not_projected'
  | 'host_shop_review_pending'
  | 'holder_record_missing'
  | 'holder_approval_not_projected'
  | 'holder_mou_not_projected'
  | 'holder_mou_signature_outstanding'
  | 'holder_review_pending'
  | 'holder_enforcement_status';

/**
 * A forward-only repair the reconciler may apply in the same run.
 * Every intent is a projection of evidence that already exists; the cron
 * re-checks its guard at write time, so applying an intent twice (or
 * after a human already fixed it) is a no-op.
 */
export type SelfRepairIntent =
  | { kind: 'materialize_requirement_rows'; enrollmentId: string; requirementTypes: string[] }
  | { kind: 'verify_requirement_rows'; enrollmentId: string; requirementTypes: string[] }
  | { kind: 'complete_requirement_rows'; enrollmentId: string; requirementTypes: string[] }
  | { kind: 'stamp_documents_submitted'; enrollmentId: string }
  | { kind: 'link_host_shop_user'; applicationId: string; partnerId: string; userId: string }
  | { kind: 'project_host_shop_approval'; applicationId: string }
  | {
      kind: 'project_holder_approval';
      holderId: string;
      approvedAt: string;
      /** Status to project to, given MOU evidence already on file. */
      toStatus: 'approved_pending_mou' | 'active';
      /** Optimistic guard: the holder status observed at classify time. */
      fromStatus: string | null;
      signedAt: string | null;
    }
  | { kind: 'project_holder_mou'; holderId: string; signedAt: string; activate: boolean };

export interface ApplicationSnag {
  role: SnagRole;
  subjectId: string;
  blocker: SnagBlocker;
  owner: SnagOwner;
  /** Plain-language next step for whoever owns it. */
  nextStep: string;
  /** Hours since the stall began; null when the start time is unknown. */
  ageHours: number | null;
  severity: SnagSeverity;
  selfRepair?: SelfRepairIntent;
  /** Stable identity for dedupe/aggregation: role:subject:blocker. */
  dedupeKey: string;
  /** Always false: snags guide and surface, they never gate a student. */
  gatesStudent: false;
}

/** Surfacing thresholds (hours). System divergence surfaces immediately. */
export const SNAG_THRESHOLDS = {
  staffHours: 48,
  applicantHours: 72,
  hostShopApprovedPendingUserHours: 24,
} as const;

/**
 * Requirement types that never gate progression (owner policy 2026-12-07;
 * same exception trigger 20261208191600 and admin approval apply).
 */
export const NON_GATING_REQUIREMENT_TYPES: ReadonlySet<string> = new Set([
  'government_id',
  'identity',
  'photo_id',
  'selfie',
]);

const APPROVED_DOCUMENT_STATES: ReadonlySet<string> = new Set([
  'approved',
  'verified',
  'accepted',
]);
const SUBMITTED_DOCUMENT_STATES: ReadonlySet<string> = new Set([
  'pending',
  'submitted',
  'uploaded',
  'in_review',
]);
const SATISFIED_REQUIREMENT_STATES: ReadonlySet<string> = new Set([
  'verified',
  'not_applicable',
]);
const APPROVED_HOLDER_STATUSES: ReadonlySet<string> = new Set([
  'approved',
  'active',
  'approved_pending_mou',
]);
// Enforcement decisions are never overwritten by projection repair: a
// suspended/terminated/revoked holder with an approved application is a
// staff decision to revisit, not a missing projection.
const ENFORCEMENT_HOLDER_STATUSES: ReadonlySet<string> = new Set([
  'suspended',
  'terminated',
  'revoked',
  'inactive',
  'rejected',
  'denied',
]);
const SIGNED_MOU_STATUSES: ReadonlySet<string> = new Set([
  'signed',
  'fully_executed',
  'countersigned',
]);

export interface RequirementRowFact {
  requirementType: string;
  status: string;
}

export interface DocumentFact {
  documentType: string;
  /** documents.verification_status ?? documents.status, raw. */
  state?: string | null;
  verified?: boolean | null;
  submittedAt?: string | null;
  verifiedAt?: string | null;
}

export interface EnrollmentFacts {
  kind: 'enrollment';
  role: 'learner' | 'apprentice';
  subjectId: string;
  enrollmentId: string;
  /** Enrollment lifecycle state (applied/payment_required/suspended/…). */
  enrollmentState?: string | null;
  status?: string | null;
  revokedAt?: string | null;
  cancelledAt?: string | null;
  /** Required document types for the program; undefined/null = unknown. */
  requiredTypes?: string[] | null;
  /** Existing enrollment_requirements rows; undefined/null = unknown. */
  requirementRows?: RequirementRowFact[] | null;
  /** Documents attributable to this enrollment; undefined/null = unknown. */
  documents?: DocumentFact[] | null;
  /** undefined = unknown; null = known not stamped. */
  documentsSubmittedAt?: string | null;
  createdAt?: string | null;
}

export interface HostShopFacts {
  kind: 'host_shop';
  role: 'host_shop';
  subjectId: string;
  applicationId: string;
  approvalStatus?: string | null;
  approvedAt?: string | null;
  createdAt?: string | null;
  partnerId?: string | null;
  /** Active partner_users link; undefined = unknown, null = known unlinked. */
  linkedUserId?: string | null;
  /**
   * Existing auth/profile user matching the contact email;
   * undefined = unknown, null = known none exists.
   */
  authUserId?: string | null;
}

export interface ProgramHolderFacts {
  kind: 'program_holder';
  role: 'program_holder';
  subjectId: string;
  applicationId: string;
  applicationStatus?: string | null;
  applicationApprovedAt?: string | null;
  applicationCreatedAt?: string | null;
  /** undefined = unknown whether a holder row exists; null = known missing. */
  holderId?: string | null;
  holderStatus?: string | null;
  holderApprovedAt?: string | null;
  mouHolderSignedAt?: string | null;
  mouStatus?: string | null;
  mouTerminated?: boolean | null;
  mouSigned?: boolean | null;
  /**
   * False when the MOU evidence needs its scoped receipt check before it
   * can be projected (e.g. the Achieve holder); the gap then surfaces to
   * staff instead of self-repairing. Defaults to true.
   */
  mouProjectionSafe?: boolean;
}

export interface UnknownFacts {
  kind: 'unknown';
  role: SnagRole;
  subjectId: string;
  reason?: string;
}

export type SnagFacts = EnrollmentFacts | HostShopFacts | ProgramHolderFacts | UnknownFacts;

function ageHours(since: string | null | undefined, now: Date): number | null {
  if (!since) return null;
  const start = Date.parse(since);
  if (!Number.isFinite(start)) return null;
  return Math.max(0, (now.getTime() - start) / 3_600_000);
}

function snag(
  facts: { role: SnagRole; subjectId: string },
  blocker: SnagBlocker,
  owner: SnagOwner,
  nextStep: string,
  age: number | null,
  severity: SnagSeverity,
  selfRepair?: SelfRepairIntent,
): ApplicationSnag {
  return {
    role: facts.role,
    subjectId: facts.subjectId,
    blocker,
    owner,
    nextStep,
    ageHours: age,
    severity,
    ...(selfRepair ? { selfRepair } : {}),
    dedupeKey: `${facts.role}:${facts.subjectId}:${blocker}`,
    gatesStudent: false,
  };
}

function unknownSnag(
  facts: { role: SnagRole; subjectId: string },
  reason: string,
): ApplicationSnag {
  return snag(
    facts,
    'unknown_facts',
    'system',
    `Facts could not be read (${reason}); advisory only — nothing is gated and no repair is attempted until the source can be read.`,
    null,
    'advisory',
  );
}

export function isApprovedDocument(doc: DocumentFact): boolean {
  const state = String(doc.state ?? '').toLowerCase();
  return APPROVED_DOCUMENT_STATES.has(state) || doc.verified === true;
}

export function isSubmittedDocument(doc: DocumentFact): boolean {
  if (isApprovedDocument(doc)) return false;
  return SUBMITTED_DOCUMENT_STATES.has(String(doc.state ?? '').toLowerCase());
}

function classifyEnrollment(facts: EnrollmentFacts, now: Date): ApplicationSnag[] {
  // Mirror trigger 20261208191500 exactly: only revoked/cancelled
  // enrollments are dead. applied / payment_required / suspended (and
  // every other live state) still get their checklist materialized.
  if (facts.revokedAt || facts.cancelledAt) return [];

  const age = ageHours(facts.createdAt, now);
  const snags: ApplicationSnag[] = [];
  const requiredKnown = Array.isArray(facts.requiredTypes);
  const rowsKnown = Array.isArray(facts.requirementRows);
  const docsKnown = Array.isArray(facts.documents);

  if (!requiredKnown || !rowsKnown) {
    snags.push(
      unknownSnag(
        facts,
        !requiredKnown ? 'required document types unread' : 'requirement rows unread',
      ),
    );
    // Without the checklist shape we cannot safely project documents or
    // stamp anything; fail safe and stop for this subject.
    return snags;
  }

  const requiredTypes = [...new Set(facts.requiredTypes as string[])];
  const rowsByType = new Map(
    (facts.requirementRows as RequirementRowFact[]).map((row) => [row.requirementType, row]),
  );
  const documents = docsKnown ? (facts.documents as DocumentFact[]) : [];
  const approvedTypes = new Set(
    documents.filter(isApprovedDocument).map((doc) => doc.documentType),
  );
  const submittedDocs = documents.filter(isSubmittedDocument);
  const submittedTypes = new Set(submittedDocs.map((doc) => doc.documentType));

  // 1. Missing requirement rows (trigger 20261208191500 divergence).
  const missingTypes = requiredTypes.filter((type) => !rowsByType.has(type));
  if (missingTypes.length > 0) {
    snags.push(
      snag(
        facts,
        'missing_requirement_rows',
        'system',
        'System materializes the missing document-checklist rows from the program requirements; the student does nothing.',
        age,
        'blocked',
        {
          kind: 'materialize_requirement_rows',
          enrollmentId: facts.enrollmentId,
          requirementTypes: missingTypes,
        },
      ),
    );
  }

  // 2. Approved documents not projected to verified (trigger 20261208191600
  //    divergence). Includes types whose row is missing entirely: after
  //    materialization the same run verifies them.
  if (docsKnown) {
    const unverifiedApproved = [...approvedTypes].filter((type) => {
      const row = rowsByType.get(type);
      return !row || !SATISFIED_REQUIREMENT_STATES.has(String(row.status).toLowerCase());
    });
    if (unverifiedApproved.length > 0) {
      snags.push(
        snag(
          facts,
          'approved_document_not_projected',
          'system',
          'System projects the already-approved documents onto the checklist as verified; the student does not re-upload.',
          age,
          'blocked',
          {
            kind: 'verify_requirement_rows',
            enrollmentId: facts.enrollmentId,
            requirementTypes: unverifiedApproved,
          },
        ),
      );
    }

    // 3. Submitted documents not projected to completed (same trigger).
    const unprojectedSubmitted = [...submittedTypes].filter((type) => {
      const row = rowsByType.get(type);
      return row && String(row.status).toLowerCase() === 'pending';
    });
    if (unprojectedSubmitted.length > 0) {
      snags.push(
        snag(
          facts,
          'submitted_document_not_projected',
          'system',
          'System marks the checklist rows for already-submitted documents as completed.',
          age,
          'blocked',
          {
            kind: 'complete_requirement_rows',
            enrollmentId: facts.enrollmentId,
            requirementTypes: unprojectedSubmitted,
          },
        ),
      );
    }
  }

  // 4. Every gating requirement satisfied but documents_submitted_at not
  //    stamped. Satisfied = row verified/not_applicable, or an approved
  //    document on file for a row this run will materialize+verify.
  //    Photo/identity types never hold the stamp.
  const gatingTypes = requiredTypes.filter(
    (type) => !NON_GATING_REQUIREMENT_TYPES.has(type),
  );
  const allGatingSatisfied =
    gatingTypes.length > 0 &&
    gatingTypes.every((type) => {
      const row = rowsByType.get(type);
      if (row && SATISFIED_REQUIREMENT_STATES.has(String(row.status).toLowerCase())) {
        return true;
      }
      return docsKnown && approvedTypes.has(type);
    });
  if (allGatingSatisfied && facts.documentsSubmittedAt === null) {
    snags.push(
      snag(
        facts,
        'documents_submitted_stamp_missing',
        'system',
        'System stamps documents_submitted_at; every gating document is already verified.',
        age,
        'blocked',
        { kind: 'stamp_documents_submitted', enrollmentId: facts.enrollmentId },
      ),
    );
  }

  if (!docsKnown) {
    // Checklist shape is known and repaired above, but without document
    // facts we cannot tell applicant-owned from staff-owned stalls.
    snags.push(unknownSnag(facts, 'documents unread'));
    return snags;
  }

  // 5. Staff-owned: a document is submitted but not decided. Uploads
  //    auto-approve on arrival, so anything still undecided needs a human
  //    look — surfaced, never silently held, and never auto-decided here.
  const undecided = submittedDocs.filter((doc) => {
    const row = rowsByType.get(doc.documentType);
    return !row || !SATISFIED_REQUIREMENT_STATES.has(String(row.status).toLowerCase());
  });
  if (undecided.length > 0) {
    const oldest = undecided
      .map((doc) => ageHours(doc.submittedAt ?? facts.createdAt, now))
      .filter((value): value is number => value !== null);
    const reviewAge = oldest.length > 0 ? Math.max(...oldest) : age;
    snags.push(
      snag(
        facts,
        'document_review_pending',
        'staff',
        'Staff reviews the submitted document(s) or confirms the auto-approval; the student has already done their part.',
        reviewAge,
        reviewAge !== null && reviewAge > SNAG_THRESHOLDS.staffHours
          ? 'attention'
          : 'advisory',
      ),
    );
  }

  // 6. Applicant-owned: gating types with no document at all. Only when
  //    the checklist rows exist — a missing row is the system's snag
  //    above, and the student must not be blamed for it.
  const outstanding = gatingTypes.filter(
    (type) =>
      rowsByType.has(type) &&
      !SATISFIED_REQUIREMENT_STATES.has(
        String(rowsByType.get(type)?.status ?? '').toLowerCase(),
      ) &&
      !approvedTypes.has(type) &&
      !submittedTypes.has(type),
  );
  if (outstanding.length > 0) {
    snags.push(
      snag(
        facts,
        'documents_outstanding',
        'applicant',
        `Applicant uploads the outstanding document(s): ${outstanding.join(', ')}. Guidance only — access is not gated on this.`,
        age,
        age !== null && age > SNAG_THRESHOLDS.applicantHours ? 'attention' : 'advisory',
      ),
    );
  }

  return snags;
}

function classifyHostShop(facts: HostShopFacts, now: Date): ApplicationSnag[] {
  const status = String(facts.approvalStatus ?? '').toLowerCase();

  if (status === 'pending') {
    const age = ageHours(facts.createdAt, now);
    if (age === null) return [unknownSnag(facts, 'application age unread')];
    if (age <= SNAG_THRESHOLDS.staffHours) return [];
    return [
      snag(
        facts,
        'host_shop_review_pending',
        'staff',
        'Staff reviews the host-shop application; it has waited past the 48h staff threshold.',
        age,
        'attention',
      ),
    ];
  }

  if (status !== 'approved_pending_user') return [];

  const age = ageHours(facts.approvedAt ?? facts.createdAt, now);
  if (age === null) return [unknownSnag(facts, 'approval time unread')];
  // The approval flow gets its window to finish linking before this is a snag.
  if (age <= SNAG_THRESHOLDS.hostShopApprovedPendingUserHours) return [];

  if (facts.linkedUserId) {
    return [
      snag(
        facts,
        'host_shop_approval_not_projected',
        'system',
        'System projects the completed user link onto the application approval status.',
        age,
        'blocked',
        { kind: 'project_host_shop_approval', applicationId: facts.applicationId },
      ),
    ];
  }
  if (facts.linkedUserId === undefined || facts.authUserId === undefined) {
    return [unknownSnag(facts, 'user-link state unread')];
  }
  if (facts.authUserId && facts.partnerId) {
    return [
      snag(
        facts,
        'host_shop_user_link_missing',
        'system',
        'System links the existing account to the approved host shop and completes the approval.',
        age,
        'blocked',
        {
          kind: 'link_host_shop_user',
          applicationId: facts.applicationId,
          partnerId: facts.partnerId,
          userId: facts.authUserId,
        },
      ),
    ];
  }
  return [
    snag(
      facts,
      'host_shop_user_link_missing',
      'staff',
      facts.partnerId
        ? 'Staff completes the auth-user creation/linking for the approved host shop; no account exists for the contact email yet.'
        : 'Staff completes host-shop provisioning; the approved application has no partner record to link a user to.',
      age,
      'blocked',
    ),
  ];
}

export function isClosedHolderMou(status: string | null | undefined, terminated?: boolean | null): boolean {
  return terminated === true || ['expired', 'terminated', 'revoked'].includes(
    String(status ?? '').trim().toLowerCase(),
  );
}

function classifyProgramHolder(facts: ProgramHolderFacts, now: Date): ApplicationSnag[] {
  const applicationStatus = String(facts.applicationStatus ?? '').toLowerCase();
  const snags: ApplicationSnag[] = [];

  if (applicationStatus === 'pending') {
    const age = ageHours(facts.applicationCreatedAt, now);
    if (age === null) return [unknownSnag(facts, 'application age unread')];
    if (age <= SNAG_THRESHOLDS.staffHours) return [];
    return [
      snag(
        facts,
        'holder_review_pending',
        'staff',
        'Staff reviews the program-holder application; it has waited past the 48h staff threshold.',
        age,
        'attention',
      ),
    ];
  }

  if (applicationStatus !== 'approved') return [];

  const approvedAge = ageHours(facts.applicationApprovedAt ?? facts.applicationCreatedAt, now);

  if (facts.holderId === undefined) {
    return [unknownSnag(facts, 'holder record lookup unread')];
  }
  if (facts.holderId === null) {
    return [
      snag(
        facts,
        'holder_record_missing',
        'staff',
        'Staff completes program-holder provisioning (owner override with audit if needed); the application is approved but no holder record exists. The system does not fabricate one.',
        approvedAge,
        'blocked',
      ),
    ];
  }

  const holderStatus = String(facts.holderStatus ?? '').toLowerCase();
  // A historical signature cannot override a later administrative decision.
  if (isClosedHolderMou(facts.mouStatus, facts.mouTerminated)) {
    return [
      snag(
        facts,
        'holder_enforcement_status',
        'staff',
        'Staff reviews the expired or terminated agreement before any holder activation.',
        approvedAge,
        'attention',
      ),
    ];
  }
  const mouSignedEvidence = Boolean(facts.mouHolderSignedAt);
  const mouProjected =
    SIGNED_MOU_STATUSES.has(String(facts.mouStatus ?? '').toLowerCase()) &&
    facts.mouSigned !== false;

  // Approved application, holder row not projected to an approved status
  // and/or missing approved_at.
  const approvalProjected =
    APPROVED_HOLDER_STATUSES.has(holderStatus) && Boolean(facts.holderApprovedAt);
  if (!approvalProjected && ENFORCEMENT_HOLDER_STATUSES.has(holderStatus)) {
    snags.push(
      snag(
        facts,
        'holder_enforcement_status',
        'staff',
        'Staff reviews the enforcement status on this holder record; the approved application does not override it and the system does not project over it.',
        approvedAge,
        'attention',
      ),
    );
  } else if (!approvalProjected) {
    if (facts.applicationApprovedAt) {
      snags.push(
        snag(
          facts,
          'holder_approval_not_projected',
          'system',
          'System projects the approved application onto the holder record (status + approved_at).',
          approvedAge,
          'blocked',
          {
            kind: 'project_holder_approval',
            holderId: facts.holderId,
            approvedAt: facts.applicationApprovedAt,
            // Never downgrade an already-active holder.
            toStatus:
              holderStatus === 'active' || (mouSignedEvidence && facts.mouProjectionSafe !== false)
                ? 'active'
                : 'approved_pending_mou',
            fromStatus: facts.holderStatus ?? null,
            signedAt: facts.mouHolderSignedAt ?? null,
          },
        ),
      );
    } else {
      snags.push(
        snag(
          facts,
          'holder_approval_not_projected',
          'staff',
          'Staff reconciles the holder record with the approved application; the approval time is not on file to project from.',
          approvedAge,
          'blocked',
        ),
      );
    }
  }

  // MOU signed on file but the projection (mou_signed / mou_status /
  // activation) never landed.
  if (mouSignedEvidence && !mouProjected) {
    if (facts.mouProjectionSafe === false) {
      snags.push(
        snag(
          facts,
          'holder_mou_not_projected',
          'staff',
          'Staff verifies the scoped MOU receipt and projects it; this holder\'s signature needs its receipt check before it can be projected.',
          ageHours(facts.mouHolderSignedAt, now),
          'blocked',
        ),
      );
    } else {
      snags.push(
        snag(
          facts,
          'holder_mou_not_projected',
          'system',
          'System projects the signed MOU onto the holder record (mou_signed, mou_status, activation).',
          ageHours(facts.mouHolderSignedAt, now),
          'blocked',
          {
            kind: 'project_holder_mou',
            holderId: facts.holderId,
            signedAt: facts.mouHolderSignedAt as string,
            activate: holderStatus === 'approved_pending_mou',
          },
        ),
      );
    }
  }

  // Approved, MOU genuinely unsigned: applicant-owned guidance.
  if (
    approvalProjected &&
    facts.mouHolderSignedAt === null &&
    String(facts.mouStatus ?? '').toLowerCase() === 'pending_signature'
  ) {
    snags.push(
      snag(
        facts,
        'holder_mou_signature_outstanding',
        'applicant',
        'Program holder signs the MOU from their onboarding link. Guidance only.',
        approvedAge,
        approvedAge !== null && approvedAge > SNAG_THRESHOLDS.applicantHours
          ? 'attention'
          : 'advisory',
      ),
    );
  }

  return snags;
}

/** Classify one subject's facts, or a batch of subjects. Pure. */
export function classifySnags(
  facts: SnagFacts | SnagFacts[],
  now: Date = new Date(),
): ApplicationSnag[] {
  const list = Array.isArray(facts) ? facts : [facts];
  const snags: ApplicationSnag[] = [];
  for (const item of list) {
    switch (item.kind) {
      case 'enrollment':
        snags.push(...classifyEnrollment(item, now));
        break;
      case 'host_shop':
        snags.push(...classifyHostShop(item, now));
        break;
      case 'program_holder':
        snags.push(...classifyProgramHolder(item, now));
        break;
      case 'unknown':
        snags.push(unknownSnag(item, item.reason ?? 'source unread'));
        break;
    }
  }
  return snags;
}

/**
 * Whether a snag must surface now (PARIS observation + staff alert
 * aggregation): system divergence immediately, staff-owned past 48h,
 * applicant-owned past 72h. Unknown-age staff/applicant snags stay
 * advisory in the response until their age can be read; unknown-facts
 * snags surface to PARIS as advisory so a blind reconciler is visible.
 */
export function shouldSurface(snagItem: ApplicationSnag): boolean {
  if (snagItem.owner === 'system') return true;
  if (snagItem.ageHours === null) return false;
  if (snagItem.owner === 'staff') return snagItem.ageHours > SNAG_THRESHOLDS.staffHours;
  return snagItem.ageHours > SNAG_THRESHOLDS.applicantHours;
}

export interface SnagSummary {
  total: number;
  selfRepairable: number;
  surfacing: number;
  byRole: Record<SnagRole, number>;
  byOwner: Record<SnagOwner, number>;
  bySeverity: Record<SnagSeverity, number>;
  byBlocker: Partial<Record<SnagBlocker, number>>;
}

export function summarizeSnags(snags: ApplicationSnag[]): SnagSummary {
  const summary: SnagSummary = {
    total: snags.length,
    selfRepairable: 0,
    surfacing: 0,
    byRole: { learner: 0, apprentice: 0, host_shop: 0, program_holder: 0 },
    byOwner: { applicant: 0, staff: 0, system: 0 },
    bySeverity: { advisory: 0, attention: 0, blocked: 0 },
    byBlocker: {},
  };
  for (const item of snags) {
    summary.byRole[item.role] += 1;
    summary.byOwner[item.owner] += 1;
    summary.bySeverity[item.severity] += 1;
    summary.byBlocker[item.blocker] = (summary.byBlocker[item.blocker] ?? 0) + 1;
    if (item.selfRepair) summary.selfRepairable += 1;
    if (shouldSurface(item)) summary.surfacing += 1;
  }
  return summary;
}

export interface SnagClassAggregate {
  blocker: SnagBlocker;
  owner: SnagOwner;
  count: number;
  oldestAgeHours: number | null;
  nextStep: string;
  dedupeKey: string;
}

/**
 * Aggregate surfacing snags by blocker+owner for PARIS observations and
 * the one staff alert per run — counts and next steps, never a flood of
 * per-student events and never student PII.
 */
export function aggregateSnagClasses(snags: ApplicationSnag[]): SnagClassAggregate[] {
  const classes = new Map<string, SnagClassAggregate>();
  for (const item of snags) {
    if (!shouldSurface(item)) continue;
    const key = `${item.blocker}:${item.owner}`;
    const existing = classes.get(key);
    if (!existing) {
      classes.set(key, {
        blocker: item.blocker,
        owner: item.owner,
        count: 1,
        oldestAgeHours: item.ageHours,
        nextStep: item.nextStep,
        dedupeKey: `application-snags:${key}`,
      });
    } else {
      existing.count += 1;
      if (
        item.ageHours !== null &&
        (existing.oldestAgeHours === null || item.ageHours > existing.oldestAgeHours)
      ) {
        existing.oldestAgeHours = item.ageHours;
      }
    }
  }
  return [...classes.values()].sort((a, b) => a.dedupeKey.localeCompare(b.dedupeKey));
}
