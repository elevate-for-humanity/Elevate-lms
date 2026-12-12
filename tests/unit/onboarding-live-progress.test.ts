import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Onboarding live-progress regressions (Dec 8, 2026).
 *
 * Directive 1: handbook / agreements / orientation are written to one
 * store and were read from another, so the checklist disagreed with
 * reality. The canonical recorder now stamps the onboarding_progress
 * mirror, readers derive from step evidence only (never the stored
 * derived fields), and the marketing orientation completion writes its
 * evidence before its mirrors.
 *
 * Directive 2: a learner with verified state funding (WIOA/WRG/WorkOne/
 * JRI + funding_verified=true) never has to confirm a funding source;
 * self-pay keeps its confirmation.
 */

// ---------------------------------------------------------------------------
// Chainable mock db. Records every write in order so tests can assert the
// write SET and its ORDER, not just final state.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;

function makeDb(config: {
  singles?: Record<string, Row | null>;
  lists?: Record<string, Row[]>;
  errors?: Record<string, { message: string } | null>;
}) {
  const writes: Array<{ table: string; op: string; payload: Row }> = [];
  const db = {
    writes,
    from(table: string) {
      const query: Record<string, unknown> = {
        select: () => query,
        eq: () => query,
        is: () => query,
        in: () => query,
        or: () => query,
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({
          data: config.singles?.[table] ?? null,
          error: null,
        }),
        insert: (payload: Row) => {
          writes.push({ table, op: 'insert', payload });
          return {
            select: () => ({
              maybeSingle: async () => ({
                data: { id: 'new-row' },
                error: config.errors?.[table] ?? null,
              }),
            }),
          };
        },
        upsert: async (payload: Row) => {
          writes.push({ table, op: 'upsert', payload });
          return { data: null, error: config.errors?.[table] ?? null };
        },
        update: (payload: Row) => {
          writes.push({ table, op: 'update', payload });
          return {
            eq: async () => ({ data: null, error: config.errors?.[table] ?? null }),
          };
        },
        then: (resolve: (result: unknown) => unknown) =>
          Promise.resolve({ data: config.lists?.[table] ?? [], error: null }).then(resolve),
      };
      return query;
    },
  };
  return db;
}

// ---------------------------------------------------------------------------
// Funding step resolution (Directive 2, pure)
// ---------------------------------------------------------------------------

import {
  hasVerifiedStateFunding,
  isStateFundedSource,
  resolveFundingStep,
} from '@/lib/onboarding/step-state';

describe('funding step resolution', () => {
  it('verified WIOA enrollment satisfies the step with no learner confirmation', () => {
    const state = resolveFundingStep({
      profileFundingConfirmed: false,
      enrollmentFundingSource: 'wioa',
      enrollmentFundingVerified: true,
    });
    expect(state.complete).toBe(true);
    expect(state.satisfiedByVerifiedFunding).toBe(true);
  });

  it.each(['WRG', 'workone_indy', 'JRI', 'WIOA - WorkOne'])(
    'verified state-funded spelling %s satisfies the step',
    (source) => {
      expect(
        hasVerifiedStateFunding({ fundingSource: source, fundingVerified: true }),
      ).toBe(true);
    },
  );

  it('state-funded but NOT verified does not satisfy the step', () => {
    const state = resolveFundingStep({
      profileFundingConfirmed: false,
      enrollmentFundingSource: 'wioa',
      enrollmentFundingVerified: false,
    });
    expect(state.complete).toBe(false);
    expect(state.satisfiedByVerifiedFunding).toBe(false);
  });

  it('self-pay keeps its confirmation requirement even when an enrollment flag says verified', () => {
    const state = resolveFundingStep({
      profileFundingConfirmed: false,
      enrollmentFundingSource: 'self_pay',
      enrollmentFundingVerified: true,
    });
    expect(state.complete).toBe(false);
    expect(state.satisfiedByVerifiedFunding).toBe(false);
  });

  it('a learner confirmation still completes the step on any path', () => {
    const state = resolveFundingStep({
      profileFundingConfirmed: true,
      enrollmentFundingSource: 'self_pay',
      enrollmentFundingVerified: false,
    });
    expect(state.complete).toBe(true);
    expect(state.satisfiedByVerifiedFunding).toBe(false);
  });

  it('isStateFundedSource rejects lookalikes', () => {
    expect(isStateFundedSource('employer')).toBe(false);
    expect(isStateFundedSource(null)).toBe(false);
    expect(isStateFundedSource('')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Progress mirror stamp (Directive 1, write side)
// ---------------------------------------------------------------------------

import { stampOnboardingProgressMirror } from '@/lib/onboarding/progress-mirror';

describe('stampOnboardingProgressMirror', () => {
  it('handbook stamp sets the handbook flag and recomputes the rollup', async () => {
    const db = makeDb({
      singles: {
        onboarding_progress: {
          status: 'in_progress',
          profile_completed: true,
          agreements_completed: true,
          handbook_acknowledged: false,
          documents_uploaded: true,
          orientation_completed: false,
        },
      },
    });
    const result = await stampOnboardingProgressMirror(db as never, {
      userId: 'learner-1',
      role: 'student',
      step: 'handbook',
      at: '2026-12-08T13:00:00Z',
    });
    expect(result.stamped).toBe(true);
    const upsert = db.writes.find((w) => w.table === 'onboarding_progress');
    expect(upsert?.payload.handbook_acknowledged).toBe(true);
    expect(upsert?.payload.handbook_acknowledged_at).toBe('2026-12-08T13:00:00Z');
    // 4 of 5 core steps done -> current_step 4, still in progress.
    expect(upsert?.payload.current_step).toBe(4);
    expect(upsert?.payload.status).toBe('in_progress');
    const profileWrite = db.writes.find((w) => w.table === 'profiles');
    expect(profileWrite?.payload.handbook_acknowledged_at).toBe('2026-12-08T13:00:00Z');
  });

  it('enrollment stamp completes the rollup when it is the last open step', async () => {
    const db = makeDb({
      singles: {
        onboarding_progress: {
          status: 'in_progress',
          profile_completed: true,
          agreements_completed: false,
          handbook_acknowledged: true,
          documents_uploaded: true,
          orientation_completed: true,
        },
      },
    });
    const result = await stampOnboardingProgressMirror(db as never, {
      userId: 'learner-1',
      step: 'agreements',
      at: '2026-12-08T13:00:00Z',
    });
    expect(result.isComplete).toBe(true);
    const upsert = db.writes.find((w) => w.table === 'onboarding_progress');
    expect(upsert?.payload.status).toBe('completed');
    expect(upsert?.payload.completed_at).toBe('2026-12-08T13:00:00Z');
  });

  it('re-stamping an already-true flag keeps the original timestamp', async () => {
    const db = makeDb({
      singles: {
        onboarding_progress: {
          status: 'in_progress',
          profile_completed: true,
          agreements_completed: true,
          handbook_acknowledged: false,
          documents_uploaded: false,
          orientation_completed: false,
        },
      },
    });
    await stampOnboardingProgressMirror(db as never, {
      userId: 'learner-1',
      step: 'agreements',
      at: '2026-12-08T13:00:00Z',
    });
    const upsert = db.writes.find((w) => w.table === 'onboarding_progress');
    expect(upsert?.payload.agreements_completed).toBe(true);
    expect(upsert?.payload).not.toHaveProperty('agreements_completed_at');
  });

  it('Kimberly stale-row scenario: a handbook stamp repairs step/current_step derivation from flags', async () => {
    // Her row sat at step='complete', current_step=5, status in_progress
    // with orientation open. A stamp must recompute current_step from the
    // flags (4), never carry the stale 5 forward.
    const db = makeDb({
      singles: {
        onboarding_progress: {
          status: 'in_progress',
          profile_completed: true,
          agreements_completed: true,
          handbook_acknowledged: false,
          documents_uploaded: true,
          orientation_completed: false,
        },
      },
    });
    await stampOnboardingProgressMirror(db as never, {
      userId: 'learner-1',
      step: 'handbook',
      at: '2026-12-08T13:00:00Z',
    });
    const upsert = db.writes.find((w) => w.table === 'onboarding_progress');
    expect(upsert?.payload.current_step).toBe(4);
    expect(upsert?.payload.is_complete).toBe(false);
  });

  it('a mirror failure never throws', async () => {
    const db = makeDb({
      singles: { onboarding_progress: null },
      errors: { onboarding_progress: { message: 'db down' } },
    });
    const result = await stampOnboardingProgressMirror(db as never, {
      userId: 'learner-1',
      step: 'handbook',
    });
    expect(result.stamped).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Canonical recorder wiring (Directive 1): signing stamps the mirror.
// ---------------------------------------------------------------------------

vi.mock('@/lib/legal/instructorCurriculumAgreementPublication', () => ({
  getApprovedInstructorCurriculumAgreement: async () => null,
}));
vi.mock('@/lib/legal/instructorCurriculumLicense', () => ({
  canSignInstructorCurriculumLicense: async () => false,
}));

import { recordAgreementAcceptance } from '@/lib/legal/recordAgreementAcceptance';

const baseParams = {
  userId: 'learner-1',
  userEmail: 'learner@example.com',
  userRole: 'student',
  documentVersion: '1.0',
  signerName: 'Learner One',
  signerEmail: 'learner@example.com',
  signatureMethod: 'checkbox' as const,
  ipAddress: '127.0.0.1',
  userAgent: 'test',
};

describe('recordAgreementAcceptance mirror stamping', () => {
  it('a learner handbook signing stamps the handbook mirror flag', async () => {
    const db = makeDb({
      singles: { license_agreement_acceptances: null, onboarding_progress: null },
    });
    const result = await recordAgreementAcceptance({
      ...baseParams,
      supabase: db as never,
      agreementType: 'handbook',
    });
    expect(result.success).toBe(true);
    const upsert = db.writes.find((w) => w.table === 'onboarding_progress');
    expect(upsert?.payload.handbook_acknowledged).toBe(true);
  });

  it('a learner enrollment signing stamps the agreements mirror flag', async () => {
    const db = makeDb({
      singles: { license_agreement_acceptances: null, onboarding_progress: null },
    });
    const result = await recordAgreementAcceptance({
      ...baseParams,
      supabase: db as never,
      agreementType: 'enrollment',
    });
    expect(result.success).toBe(true);
    const upsert = db.writes.find((w) => w.table === 'onboarding_progress');
    expect(upsert?.payload.agreements_completed).toBe(true);
  });

  it('an already-recorded signing still heals the mirror', async () => {
    const db = makeDb({
      singles: {
        license_agreement_acceptances: { id: 'existing-1' },
        onboarding_progress: null,
      },
    });
    const result = await recordAgreementAcceptance({
      ...baseParams,
      supabase: db as never,
      agreementType: 'handbook',
    });
    expect(result.alreadyExists).toBe(true);
    expect(db.writes.some((w) => w.table === 'onboarding_progress')).toBe(true);
  });

  it('a staff signing does not touch the learner mirror', async () => {
    const db = makeDb({
      singles: { license_agreement_acceptances: null, onboarding_progress: null },
    });
    const result = await recordAgreementAcceptance({
      ...baseParams,
      supabase: db as never,
      userRole: 'staff',
      agreementType: 'handbook',
    });
    expect(result.success).toBe(true);
    expect(db.writes.some((w) => w.table === 'onboarding_progress')).toBe(false);
  });

  it('a non-step agreement type (ferpa) records without a mirror stamp', async () => {
    const db = makeDb({
      singles: { license_agreement_acceptances: null, onboarding_progress: null },
    });
    const result = await recordAgreementAcceptance({
      ...baseParams,
      supabase: db as never,
      agreementType: 'ferpa',
    });
    expect(result.success).toBe(true);
    expect(db.writes.some((w) => w.table === 'onboarding_progress')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Marketing orientation completion (phantom-flip regression): evidence
// first, mirrors second, no partial completion.
// ---------------------------------------------------------------------------

import { completeLearnerOrientation } from '@/lib/onboarding/complete-orientation';

describe('completeLearnerOrientation', () => {
  it('succeeds end to end: evidence write lands before both mirrors', async () => {
    const db = makeDb({
      singles: {
        onboarding_progress: {
          status: 'in_progress',
          profile_completed: true,
          agreements_completed: true,
          handbook_acknowledged: true,
          documents_uploaded: true,
          orientation_completed: false,
        },
      },
    });
    const result = await completeLearnerOrientation(db as never, 'learner-1', '2026-12-08T13:42:59Z');
    expect(result.ok).toBe(true);
    const order = db.writes.map((w) => w.table);
    expect(order).toEqual(['orientation_completions', 'profiles', 'onboarding_progress']);
    const evidence = db.writes[0];
    expect(evidence.payload.completed_at).toBe('2026-12-08T13:42:59Z');
    const progress = db.writes.find((w) => w.table === 'onboarding_progress');
    expect(progress?.payload.orientation_completed).toBe(true);
    expect(progress?.payload.status).toBe('completed');
  });

  it('when the evidence write fails, NO mirror is written (the Dec 8 phantom flip)', async () => {
    const db = makeDb({
      singles: { onboarding_progress: { status: 'in_progress' } },
      errors: {
        orientation_completions: {
          message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification',
        },
      },
    });
    const result = await completeLearnerOrientation(db as never, 'learner-1');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.stage).toBe('evidence');
    expect(db.writes.map((w) => w.table)).toEqual(['orientation_completions']);
  });

  it('does not mark the profile onboarding_completed when other steps are still open', async () => {
    const db = makeDb({
      singles: {
        onboarding_progress: {
          status: 'in_progress',
          profile_completed: true,
          agreements_completed: false,
          handbook_acknowledged: false,
          documents_uploaded: false,
          orientation_completed: false,
        },
      },
    });
    const result = await completeLearnerOrientation(db as never, 'learner-1');
    expect(result.ok).toBe(true);
    const profile = db.writes.find((w) => w.table === 'profiles');
    expect(profile?.payload.orientation_completed).toBe(true);
    expect(profile?.payload).not.toHaveProperty('onboarding_completed');
  });
});

// ---------------------------------------------------------------------------
// LMS workspace (dashboard checklist): orientation derives from step
// evidence only — a stale stored status can no longer complete it.
// ---------------------------------------------------------------------------

const workspaceState = vi.hoisted(() => ({
  progressRow: null as Row | null,
  enrollmentOrientationAt: null as string | null,
}));

const workspaceDb = vi.hoisted(() => ({
  auth: { getUser: async () => ({ data: { user: { id: 'learner' } } }) },
  from: (table: string) => {
    const rows: Record<string, unknown> = {
      profiles: {
        full_name: 'QA Learner',
        phone: '555-0100',
        onboarding_completed: false,
        orientation_completed: false,
        orientation_completed_at: null,
        handbook_acknowledged_at: null,
      },
      onboarding_progress: workspaceState.progressRow,
      license_agreement_acceptances: [],
      digital_binders: null,
      orientation_completions: null,
      handbook_acknowledgments: null,
    };
    const query: Record<string, unknown> = {
      select: () => query,
      eq: () => query,
      is: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
      then: (resolve: (result: unknown) => unknown) =>
        Promise.resolve({ data: rows[table] ?? [], error: null }).then(resolve),
    };
    return query;
  },
}));

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => workspaceDb }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => workspaceDb }));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: async () => ({ previewing: false, userId: 'learner' }),
}));
vi.mock('@/lib/enrollments/getUserEnrollments', () => ({
  getUserEnrollments: async () => ({
    error: null,
    enrollments: [
      {
        source_table: 'program_enrollments',
        enrollment_id: 'enrollment-1',
        user_key: 'learner',
        program_id: 'program-1',
        program_slug: 'bookkeeping',
        program_title: 'Bookkeeping',
        course_id: 'course-1',
        course_title: 'Bookkeeping',
        course_description: null,
        duration_hours: null,
        provider_id: null,
        provider_name: null,
        status: 'active',
        progress: 0,
        delivery_mode: 'internal',
        inferred_delivery_mode: false,
        continue_url: '/lms/courses/course-1',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: null,
        orientation_completed_at: workspaceState.enrollmentOrientationAt,
      },
    ],
  }),
}));

import { loadLearnerWorkspace } from '@/lib/learner/workspace';

describe('learner workspace orientation derivation', () => {
  beforeEach(() => {
    workspaceState.enrollmentOrientationAt = null;
    workspaceState.progressRow = {
      profile_completed: true,
      agreements_completed: true,
      handbook_acknowledged: true,
      documents_uploaded: true,
      orientation_completed: false,
      // The stale derived fields that used to leak into the checklist:
      status: 'completed',
      step: 'complete',
      completed_at: '2026-12-07T15:08:00Z',
    };
  });

  it('a stale stored status=completed does NOT mark orientation complete without evidence', async () => {
    const workspace = await loadLearnerWorkspace('learner');
    const orientation = workspace.onboardingSteps.find((s) => s.id === 'orientation');
    expect(orientation?.status).toBe('missing');
  });

  it('the enrollment orientation timestamp (LMS action) completes the step', async () => {
    workspaceState.enrollmentOrientationAt = '2026-12-08T14:00:00Z';
    const workspace = await loadLearnerWorkspace('learner');
    const orientation = workspace.onboardingSteps.find((s) => s.id === 'orientation');
    expect(orientation?.status).toBe('complete');
    expect(orientation?.completedAt).toBe('2026-12-08T14:00:00Z');
  });
});
