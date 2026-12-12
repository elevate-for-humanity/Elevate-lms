import { describe, expect, it } from 'vitest';

import {
  aggregateSnagClasses,
  classifySnags,
  shouldSurface,
  summarizeSnags,
  type EnrollmentFacts,
  type HostShopFacts,
  type ProgramHolderFacts,
} from '../../lib/application-snags/convergence';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

function enrollment(overrides: Partial<EnrollmentFacts> = {}): EnrollmentFacts {
  return {
    kind: 'enrollment',
    role: 'learner',
    subjectId: 'enrollment-1',
    enrollmentId: 'enrollment-1',
    enrollmentState: 'applied',
    status: 'applied',
    revokedAt: null,
    cancelledAt: null,
    requiredTypes: ['government_id', 'transcript'],
    requirementRows: [
      { requirementType: 'government_id', status: 'verified' },
      { requirementType: 'transcript', status: 'verified' },
    ],
    documents: [],
    documentsSubmittedAt: hoursAgo(1),
    createdAt: hoursAgo(100),
    ...overrides,
  };
}

describe('application snags convergence classifier', () => {
  it('reports no snags for a fully converged enrollment', () => {
    expect(classifySnags(enrollment(), NOW)).toEqual([]);
  });

  it('materializes missing requirement rows in applied/payment_required/suspended states', () => {
    for (const enrollmentState of ['applied', 'payment_required', 'suspended']) {
      const snags = classifySnags(
        enrollment({
          enrollmentState,
          status: enrollmentState,
          requirementRows: [],
          documentsSubmittedAt: null,
        }),
        NOW,
      );
      const missing = snags.find((s) => s.blocker === 'missing_requirement_rows');
      expect(missing).toMatchObject({
        owner: 'system',
        severity: 'blocked',
        gatesStudent: false,
        selfRepair: {
          kind: 'materialize_requirement_rows',
          enrollmentId: 'enrollment-1',
          requirementTypes: ['government_id', 'transcript'],
        },
      });
      expect(missing && shouldSurface(missing)).toBe(true);
    }
  });

  it('leaves revoked/cancelled enrollments alone, mirroring the trigger', () => {
    expect(
      classifySnags(enrollment({ revokedAt: hoursAgo(1), requirementRows: [] }), NOW),
    ).toEqual([]);
    expect(
      classifySnags(enrollment({ cancelledAt: hoursAgo(1), requirementRows: [] }), NOW),
    ).toEqual([]);
  });

  it('projects approved documents to verified and stamps documents_submitted_at', () => {
    const snags = classifySnags(
      enrollment({
        role: 'apprentice',
        requirementRows: [
          { requirementType: 'government_id', status: 'pending' },
          { requirementType: 'transcript', status: 'completed' },
        ],
        documents: [
          { documentType: 'government_id', state: 'approved', verifiedAt: hoursAgo(2) },
          { documentType: 'transcript', state: null, verified: true, verifiedAt: hoursAgo(2) },
        ],
        documentsSubmittedAt: null,
      }),
      NOW,
    );
    expect(snags.map((s) => s.blocker)).toEqual([
      'approved_document_not_projected',
      'documents_submitted_stamp_missing',
    ]);
    expect(snags[0].selfRepair).toMatchObject({
      kind: 'verify_requirement_rows',
      requirementTypes: ['government_id', 'transcript'],
    });
    expect(snags[1].selfRepair).toMatchObject({ kind: 'stamp_documents_submitted' });
    expect(snags.every((s) => s.owner === 'system' && !s.gatesStudent)).toBe(true);
  });

  it('never lets photo/identity types hold the documents stamp', () => {
    const snags = classifySnags(
      enrollment({
        requirementRows: [
          { requirementType: 'government_id', status: 'pending' },
          { requirementType: 'transcript', status: 'verified' },
        ],
        documentsSubmittedAt: null,
      }),
      NOW,
    );
    expect(snags.map((s) => s.blocker)).toContain('documents_submitted_stamp_missing');
    // government_id outstanding is not an applicant snag either.
    expect(snags.map((s) => s.blocker)).not.toContain('documents_outstanding');
  });

  it('marks submitted documents completed and surfaces the review to staff past 48h', () => {
    const snags = classifySnags(
      enrollment({
        requirementRows: [
          { requirementType: 'government_id', status: 'verified' },
          { requirementType: 'transcript', status: 'pending' },
        ],
        documents: [
          { documentType: 'transcript', state: 'submitted', submittedAt: hoursAgo(60) },
        ],
        documentsSubmittedAt: null,
      }),
      NOW,
    );
    const projected = snags.find((s) => s.blocker === 'submitted_document_not_projected');
    expect(projected?.selfRepair).toMatchObject({ kind: 'complete_requirement_rows' });
    const review = snags.find((s) => s.blocker === 'document_review_pending');
    expect(review).toMatchObject({ owner: 'staff', severity: 'attention' });
    expect(review?.ageHours).toBeCloseTo(60);
    expect(review && shouldSurface(review)).toBe(true);
  });

  it('keeps a fresh staff review advisory and unsurfaced', () => {
    const snags = classifySnags(
      enrollment({
        requirementRows: [
          { requirementType: 'government_id', status: 'verified' },
          { requirementType: 'transcript', status: 'completed' },
        ],
        documents: [
          { documentType: 'transcript', state: 'in_review', submittedAt: hoursAgo(4) },
        ],
        documentsSubmittedAt: null,
      }),
      NOW,
    );
    const review = snags.find((s) => s.blocker === 'document_review_pending');
    expect(review).toMatchObject({ owner: 'staff', severity: 'advisory' });
    expect(review && shouldSurface(review)).toBe(false);
  });

  it('assigns outstanding documents to the applicant past 72h, without gating', () => {
    const snags = classifySnags(
      enrollment({
        requirementRows: [
          { requirementType: 'government_id', status: 'verified' },
          { requirementType: 'transcript', status: 'pending' },
        ],
        documents: [],
        documentsSubmittedAt: null,
        createdAt: hoursAgo(80),
      }),
      NOW,
    );
    expect(snags).toHaveLength(1);
    expect(snags[0]).toMatchObject({
      blocker: 'documents_outstanding',
      owner: 'applicant',
      severity: 'attention',
      gatesStudent: false,
    });
    expect(shouldSurface(snags[0])).toBe(true);
    expect(snags[0].selfRepair).toBeUndefined();
  });

  it('does not blame the applicant when the checklist row itself is missing', () => {
    const snags = classifySnags(
      enrollment({ requirementRows: [], documents: [], documentsSubmittedAt: null }),
      NOW,
    );
    expect(snags.map((s) => s.blocker)).toEqual(['missing_requirement_rows']);
  });

  it('fails safe to advisory system snags when facts are unknown', () => {
    const unknownRows = classifySnags(
      enrollment({ requirementRows: undefined, documentsSubmittedAt: null }),
      NOW,
    );
    expect(unknownRows).toHaveLength(1);
    expect(unknownRows[0]).toMatchObject({
      blocker: 'unknown_facts',
      owner: 'system',
      severity: 'advisory',
      gatesStudent: false,
    });
    expect(unknownRows[0].selfRepair).toBeUndefined();

    const unknownDocs = classifySnags(
      enrollment({ documents: undefined, documentsSubmittedAt: null }),
      NOW,
    );
    expect(unknownDocs.map((s) => s.blocker)).toContain('unknown_facts');
    expect(unknownDocs.every((s) => !s.gatesStudent)).toBe(true);

    const unknownSubject = classifySnags(
      { kind: 'unknown', role: 'learner', subjectId: 'x', reason: 'query failed' },
      NOW,
    );
    expect(unknownSubject[0]).toMatchObject({ blocker: 'unknown_facts', severity: 'advisory' });
  });

  it('self-repairs a host-shop link when the account already exists', () => {
    const facts: HostShopFacts = {
      kind: 'host_shop',
      role: 'host_shop',
      subjectId: 'partner-app-1',
      applicationId: 'partner-app-1',
      approvalStatus: 'approved_pending_user',
      approvedAt: hoursAgo(30),
      createdAt: hoursAgo(200),
      partnerId: 'partner-1',
      linkedUserId: null,
      authUserId: 'user-1',
    };
    const snags = classifySnags(facts, NOW);
    expect(snags).toHaveLength(1);
    expect(snags[0]).toMatchObject({
      blocker: 'host_shop_user_link_missing',
      owner: 'system',
      selfRepair: { kind: 'link_host_shop_user', partnerId: 'partner-1', userId: 'user-1' },
    });
  });

  it('surfaces host-shop approved_pending_user to staff when no account exists', () => {
    const snags = classifySnags(
      {
        kind: 'host_shop',
        role: 'host_shop',
        subjectId: 'partner-app-1',
        applicationId: 'partner-app-1',
        approvalStatus: 'approved_pending_user',
        approvedAt: hoursAgo(30),
        partnerId: 'partner-1',
        linkedUserId: null,
        authUserId: null,
      },
      NOW,
    );
    expect(snags[0]).toMatchObject({ owner: 'staff', severity: 'blocked' });
    expect(snags[0].selfRepair).toBeUndefined();
    expect(shouldSurface(snags[0])).toBe(false); // staff threshold is 48h
  });

  it('gives the host-shop approval flow its 24h window', () => {
    const snags = classifySnags(
      {
        kind: 'host_shop',
        role: 'host_shop',
        subjectId: 'partner-app-1',
        applicationId: 'partner-app-1',
        approvalStatus: 'approved_pending_user',
        approvedAt: hoursAgo(2),
        partnerId: 'partner-1',
        linkedUserId: null,
        authUserId: null,
      },
      NOW,
    );
    expect(snags).toEqual([]);
  });

  it('projects a completed host-shop link onto the approval status', () => {
    const snags = classifySnags(
      {
        kind: 'host_shop',
        role: 'host_shop',
        subjectId: 'partner-app-1',
        applicationId: 'partner-app-1',
        approvalStatus: 'approved_pending_user',
        approvedAt: hoursAgo(30),
        partnerId: 'partner-1',
        linkedUserId: 'user-1',
        authUserId: 'user-1',
      },
      NOW,
    );
    expect(snags[0]).toMatchObject({
      blocker: 'host_shop_approval_not_projected',
      owner: 'system',
      selfRepair: { kind: 'project_host_shop_approval' },
    });
  });

  function holder(overrides: Partial<ProgramHolderFacts> = {}): ProgramHolderFacts {
    return {
      kind: 'program_holder',
      role: 'program_holder',
      subjectId: 'holder-app-1',
      applicationId: 'holder-app-1',
      applicationStatus: 'approved',
      applicationApprovedAt: hoursAgo(100),
      applicationCreatedAt: hoursAgo(200),
      holderId: 'holder-1',
      holderStatus: 'approved_pending_mou',
      holderApprovedAt: hoursAgo(100),
      mouHolderSignedAt: null,
      mouStatus: 'pending_signature',
      mouSigned: false,
      ...overrides,
    };
  }

  it('assigns an unsigned MOU to the holder as guidance past 72h', () => {
    const snags = classifySnags(holder(), NOW);
    expect(snags).toHaveLength(1);
    expect(snags[0]).toMatchObject({
      blocker: 'holder_mou_signature_outstanding',
      owner: 'applicant',
      severity: 'attention',
      gatesStudent: false,
    });
  });

  it('projects a signed MOU and activates the holder', () => {
    const snags = classifySnags(
      holder({ mouHolderSignedAt: hoursAgo(5), mouStatus: 'pending_signature' }),
      NOW,
    );
    expect(snags).toHaveLength(1);
    expect(snags[0]).toMatchObject({
      blocker: 'holder_mou_not_projected',
      owner: 'system',
      selfRepair: { kind: 'project_holder_mou', holderId: 'holder-1', activate: true },
    });
  });

  it('routes receipt-scoped MOU evidence to staff instead of self-repairing', () => {
    const snags = classifySnags(
      holder({
        mouHolderSignedAt: hoursAgo(90),
        mouStatus: 'pending_signature',
        mouProjectionSafe: false,
      }),
      NOW,
    );
    expect(snags[0]).toMatchObject({ blocker: 'holder_mou_not_projected', owner: 'staff' });
    expect(snags[0].selfRepair).toBeUndefined();
    expect(shouldSurface(snags[0])).toBe(true);
  });

  it('surfaces an approved holder application with no holder record to staff', () => {
    const snags = classifySnags(holder({ holderId: null }), NOW);
    expect(snags).toHaveLength(1);
    expect(snags[0]).toMatchObject({ blocker: 'holder_record_missing', owner: 'staff' });
    expect(snags[0].selfRepair).toBeUndefined();
  });

  it('projects holder approval from the application approval time', () => {
    const snags = classifySnags(
      holder({ holderStatus: 'pending', holderApprovedAt: null }),
      NOW,
    );
    const projection = snags.find((s) => s.blocker === 'holder_approval_not_projected');
    expect(projection).toMatchObject({
      owner: 'system',
      selfRepair: {
        kind: 'project_holder_approval',
        holderId: 'holder-1',
        toStatus: 'approved_pending_mou',
        fromStatus: 'pending',
      },
    });
  });

  it('never projects approval over an enforcement holder status', () => {
    for (const holderStatus of ['suspended', 'terminated', 'revoked']) {
      const snags = classifySnags(holder({ holderStatus, holderApprovedAt: null }), NOW);
      const enforcement = snags.find((s) => s.blocker === 'holder_enforcement_status');
      expect(enforcement).toMatchObject({ owner: 'staff' });
      expect(snags.every((s) => s.selfRepair === undefined)).toBe(true);
    }
  });

  it('surfaces pending host-shop and holder reviews to staff past 48h only', () => {
    const hostPending = classifySnags(
      {
        kind: 'host_shop',
        role: 'host_shop',
        subjectId: 'partner-app-2',
        applicationId: 'partner-app-2',
        approvalStatus: 'pending',
        createdAt: hoursAgo(50),
      },
      NOW,
    );
    expect(hostPending[0]).toMatchObject({ blocker: 'host_shop_review_pending', owner: 'staff' });

    const holderFresh = classifySnags(
      holder({ applicationStatus: 'pending', applicationCreatedAt: hoursAgo(10) }),
      NOW,
    );
    expect(holderFresh).toEqual([]);
  });

  it('summarizes and aggregates by blocker+owner without per-subject flooding', () => {
    const snags = classifySnags(
      [
        enrollment({ subjectId: 'e1', enrollmentId: 'e1', requirementRows: [], documentsSubmittedAt: null }),
        enrollment({ subjectId: 'e2', enrollmentId: 'e2', requirementRows: [], documentsSubmittedAt: null }),
        holder(),
      ],
      NOW,
    );
    const summary = summarizeSnags(snags);
    expect(summary.total).toBe(3);
    expect(summary.byRole.learner).toBe(2);
    expect(summary.byRole.program_holder).toBe(1);
    expect(summary.byOwner.system).toBe(2);
    expect(summary.selfRepairable).toBe(2);
    expect(summary.surfacing).toBe(3);

    const classes = aggregateSnagClasses(snags);
    const missing = classes.find((c) => c.blocker === 'missing_requirement_rows');
    expect(missing).toMatchObject({ owner: 'system', count: 2 });
    expect(missing?.dedupeKey).toBe('application-snags:missing_requirement_rows:system');
    expect(missing?.nextStep).toContain('materializes');
  });

  it('gives every snag a stable dedupe key and never gates the student', () => {
    const snags = classifySnags(
      [
        enrollment({ requirementRows: [], documentsSubmittedAt: null }),
        holder({ holderId: null }),
        { kind: 'unknown', role: 'host_shop', subjectId: 'h1' },
      ],
      NOW,
    );
    for (const item of snags) {
      expect(item.dedupeKey).toBe(`${item.role}:${item.subjectId}:${item.blocker}`);
      expect(item.gatesStudent).toBe(false);
      expect(item.nextStep.length).toBeGreaterThan(0);
    }
  });
});
