import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeProgressRollup,
  resolveHandbookStep,
  resolveOrientationStep,
  resolveProfileStep,
} from '@/lib/onboarding/step-state';

// ---------------------------------------------------------------------------
// Pure resolver tests — the per-step source map made executable.
// ---------------------------------------------------------------------------

describe('onboarding step-state resolver', () => {
  it('Kimberly scenario: orientation complete on the profile reads complete even with a stale progress row', () => {
    // Live evidence, Dec 7 2026: profiles.orientation_completed = true while
    // her onboarding_progress row sat at step='schedule', current_step=0,
    // with no orientation representation at all.
    const state = resolveOrientationStep({
      profileOrientationCompleted: true,
      profileOrientationCompletedAt: '2026-12-06T15:04:00Z',
      progress: { orientation_completed: false, orientation_completed_at: null },
      orientationCompletionsAt: null,
      enrollmentOrientationCompletedAt: null,
    });
    expect(state.complete).toBe(true);
    expect(state.completedAt).toBe('2026-12-06T15:04:00Z');
  });

  it('orientation completed through the program video flow (orientation_completions only) reads complete', () => {
    const state = resolveOrientationStep({
      profileOrientationCompleted: false,
      profileOrientationCompletedAt: null,
      progress: { orientation_completed: false },
      orientationCompletionsAt: '2026-11-20T10:00:00Z',
      enrollmentOrientationCompletedAt: null,
    });
    expect(state.complete).toBe(true);
    expect(state.completedAt).toBe('2026-11-20T10:00:00Z');
  });

  it('orientation with no evidence anywhere stays incomplete', () => {
    const state = resolveOrientationStep({
      profileOrientationCompleted: false,
      progress: {},
      orientationCompletionsAt: null,
      enrollmentOrientationCompletedAt: null,
    });
    expect(state.complete).toBe(false);
    expect(state.completedAt).toBeNull();
  });

  it('profile step honors the profile record when the progress mirror lags', () => {
    // Kimberly again: progress.profile_completed = false while the
    // dashboard showed her profile complete from name + phone.
    const state = resolveProfileStep({
      progress: { profile_completed: false },
      fullName: 'Kimberly Pritchett',
      phone: '317-509-1035',
    });
    expect(state.complete).toBe(true);
  });

  it('handbook reads complete from any recording store', () => {
    expect(resolveHandbookStep({ acknowledgmentAt: '2026-12-01T09:00:00Z' }).complete).toBe(true);
    expect(resolveHandbookStep({ acceptanceSigned: true, acceptanceAt: '2026-12-01T09:00:00Z' }).complete).toBe(true);
    expect(resolveHandbookStep({ progress: { handbook_acknowledged: true } }).complete).toBe(true);
    expect(resolveHandbookStep({ profileHandbookAcknowledgedAt: '2026-12-01T09:00:00Z' }).complete).toBe(true);
    expect(resolveHandbookStep({}).complete).toBe(false);
  });

  it('rollup counts all five core steps and requires the handbook', () => {
    const almost = computeProgressRollup({
      profile_completed: true,
      agreements_completed: true,
      handbook_acknowledged: false,
      documents_uploaded: true,
      orientation_completed: true,
    });
    expect(almost.isComplete).toBe(false);
    expect(almost.nextStep).toBe('handbook');
    expect(almost.currentStep).toBe(4);
    expect(almost.status).toBe('in_progress');

    const done = computeProgressRollup({
      profile_completed: true,
      agreements_completed: true,
      handbook_acknowledged: true,
      documents_uploaded: true,
      orientation_completed: true,
    });
    expect(done.isComplete).toBe(true);
    expect(done.currentStep).toBe(5);
    expect(done.status).toBe('completed');
  });
});

// ---------------------------------------------------------------------------
// Workspace integration — mocked Supabase, following
// learner-workspace-agreement-context.test.ts.
// ---------------------------------------------------------------------------

const ws = vi.hoisted(() => ({
  signedIn: true,
  profile: {} as Record<string, unknown>,
  progress: null as Record<string, unknown> | null,
  orientationCompletions: null as Record<string, unknown> | null,
  handbookAck: null as Record<string, unknown> | null,
  acceptances: [] as Array<Record<string, unknown>>,
}));

const wsDb = vi.hoisted(() => ({
  auth: { getUser: async () => ({ data: { user: ws.signedIn ? { id: 'learner' } : null } }) },
  from: (table: string) => {
    const rows: Record<string, unknown> = {
      profiles: ws.profile,
      onboarding_progress: ws.progress,
      enrollment_requirements: [
        { id: 'requirement', status: 'verified', requirement_type: 'identity', title: 'Identity' },
      ],
      license_agreement_acceptances: ws.acceptances,
      digital_binders: null,
      orientation_completions: ws.orientationCompletions,
      handbook_acknowledgments: ws.handbookAck,
    };
    const query: Record<string, unknown> = {
      select: () => query,
      eq: () => query,
      is: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
      then: (resolve: (result: unknown) => unknown) =>
        Promise.resolve({ data: rows[table], error: null }).then(resolve),
    };
    return query;
  },
}));

// One module mock, two fakes: each describe points `clients.current` at
// its own fake before running (tests in a file run sequentially).
const clients = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => clients.current }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => clients.current }));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: async () => ({ previewing: false, userId: 'learner' }),
}));
vi.mock('@/lib/enrollments/getUserEnrollments', () => ({
  getUserEnrollments: async () => ({
    error: null,
    enrollments: [
      {
        source_table: 'program_enrollments',
        enrollment_id: 'enrollment',
        status: 'active',
        program_slug: 'hvac-technician',
        course_id: 'course',
        continue_url: '/lms/courses/course',
      },
    ],
  }),
}));

import { loadLearnerWorkspace } from '@/lib/learner/workspace';

describe('learner workspace checklist sources', () => {
  beforeEach(() => {
    clients.current = wsDb;
    ws.signedIn = true;
    ws.profile = { full_name: 'QA Learner', phone: '555-0100', orientation_completed: false, orientation_completed_at: null, handbook_acknowledged_at: null };
    ws.progress = { profile_completed: true, status: 'in_progress', completed_at: null, orientation_completed: false };
    ws.orientationCompletions = null;
    ws.handbookAck = null;
    ws.acceptances = [{ agreement_type: 'enrollment', document_version: '1.0', accepted_at: '2026-12-01T09:00:00Z' }];
  });

  it('shows orientation complete when only orientation_completions holds the record (program video flow)', async () => {
    ws.orientationCompletions = { completed_at: '2026-11-20T10:00:00Z' };
    const workspace = await loadLearnerWorkspace('learner', 'student');
    const orientation = workspace.onboardingSteps.find((step) => step.id === 'orientation');
    expect(orientation?.status).toBe('complete');
    expect(orientation?.completedAt).toBe('2026-11-20T10:00:00Z');
  });

  it('Kimberly scenario: orientation timestamp comes from the profile, not the progress rollup', async () => {
    ws.profile = {
      full_name: 'Kimberly Pritchett',
      phone: '317-509-1035',
      orientation_completed: true,
      orientation_completed_at: '2026-12-06T15:04:00Z',
      handbook_acknowledged_at: null,
    };
    ws.progress = {
      profile_completed: false,
      profile_completed_at: null,
      status: 'in_progress',
      step: 'schedule',
      completed_at: null,
      orientation_completed: false,
    };
    const workspace = await loadLearnerWorkspace('learner', 'student');
    const orientation = workspace.onboardingSteps.find((step) => step.id === 'orientation');
    expect(orientation?.status).toBe('complete');
    expect(orientation?.completedAt).toBe('2026-12-06T15:04:00Z');
    const profile = workspace.onboardingSteps.find((step) => step.id === 'profile');
    expect(profile?.status).toBe('complete');
  });

  it('shows the handbook signed when only handbook_acknowledgments holds the record (marketing flow)', async () => {
    ws.handbookAck = { acknowledged_at: '2026-12-02T11:00:00Z' };
    const workspace = await loadLearnerWorkspace('learner', 'student');
    const handbook = workspace.agreements.find((item) => item.type === 'handbook');
    expect(handbook?.signed).toBe(true);
    expect(handbook?.acceptedAt).toBe('2026-12-02T11:00:00Z');
  });
});

// ---------------------------------------------------------------------------
// Step-complete handler — the writer must record orientation on the
// progress row and must not declare completion without the handbook.
// ---------------------------------------------------------------------------

const hd = vi.hoisted(() => ({
  progressRow: null as Record<string, unknown> | null,
  profileRow: null as Record<string, unknown> | null,
  progressUpserts: [] as Array<Record<string, unknown>>,
  progressUpdates: [] as Array<Record<string, unknown>>,
  profileUpdates: [] as Array<Record<string, unknown>>,
}));

function handlerDb() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'learner' } }, error: null }) },
    from: (table: string) => {
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: hd.profileRow, error: null }) }),
          }),
          update: (payload: Record<string, unknown>) => {
            hd.profileUpdates.push(payload);
            return { eq: async () => ({ error: null }) };
          },
        };
      }
      if (table === 'onboarding_progress') {
        return {
          upsert: async (payload: Record<string, unknown>) => {
            hd.progressUpserts.push(payload);
            hd.progressRow = { ...(hd.progressRow ?? {}), ...payload };
            return { error: null };
          },
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: hd.progressRow, error: null }) }),
          }),
          update: (payload: Record<string, unknown>) => {
            hd.progressUpdates.push(payload);
            return { eq: async () => ({ error: null }) };
          },
        };
      }
      // program_enrollments
      return {
        update: () => ({
          eq: () => ({ in: async () => ({ error: null }) }),
        }),
      };
    },
  };
}

vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));

import { handleLearnerOnboardingStep } from '@/lib/onboarding/complete-step-handler';

async function postStep(step: string) {
  return handleLearnerOnboardingStep(
    new Request('http://localhost/api/onboarding/complete-step', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ step }),
    }),
  );
}

describe('step-complete handler writes the checklist source', () => {
  beforeEach(() => {
    clients.current = handlerDb();
    hd.progressUpserts = [];
    hd.progressUpdates = [];
    hd.profileUpdates = [];
    hd.profileRow = {
      role: 'student',
      orientation_completed: false,
      orientation_completed_at: null,
      documents_submitted_at: null,
      agreements_signed_at: null,
      handbook_acknowledged_at: null,
    };
    hd.progressRow = {
      user_id: 'learner',
      profile_completed: true,
      agreements_completed: true,
      handbook_acknowledged: false,
      documents_uploaded: true,
      orientation_completed: false,
    };
  });

  it('records orientation on the onboarding_progress row itself', async () => {
    const response = await postStep('orientation');
    expect(response.status).toBe(200);
    const upsert = hd.progressUpserts.at(-1);
    expect(upsert?.orientation_completed).toBe(true);
    expect(typeof upsert?.orientation_completed_at).toBe('string');
  });

  it('does not declare onboarding complete while the handbook is unacknowledged', async () => {
    const response = await postStep('orientation');
    const body = await response.json();
    expect(body.allComplete).toBe(false);
    const rollupWrite = hd.progressUpdates.at(-1);
    expect(rollupWrite?.is_complete).toBe(false);
    expect(rollupWrite?.status).toBe('in_progress');
    expect(hd.profileUpdates.some((update) => 'onboarding_completed' in update)).toBe(false);
  });

  it('declares completion once every core step including the handbook is done', async () => {
    hd.progressRow = { ...hd.progressRow, handbook_acknowledged: true };
    const response = await postStep('orientation');
    const body = await response.json();
    expect(body.allComplete).toBe(true);
    const rollupWrite = hd.progressUpdates.at(-1);
    expect(rollupWrite?.is_complete).toBe(true);
    expect(rollupWrite?.current_step).toBe(5);
    expect(hd.profileUpdates.some((update) => update.onboarding_completed === true)).toBe(true);
  });
});
