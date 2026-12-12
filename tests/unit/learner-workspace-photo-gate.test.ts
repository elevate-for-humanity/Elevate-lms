import { beforeEach, describe, expect, it, vi } from 'vitest';

// Owner policy (Dec 7, 2026): a missing or unverified photo (the
// government_id / identity requirement — the item a student's selfie
// satisfies) must not block onboarding progression. It stays on the
// checklist as an outstanding to-do; every other requirement gates
// exactly as before. Kimberly Pritchett's Dec 6 block is the scenario
// these tests reproduce and verify fixed.

type RequirementRow = {
  id: string;
  requirement_type: string;
  title: string;
  description: string | null;
  due_date: string | null;
  priority: string;
  status: string;
  evidence_url: string | null;
};

const row = (requirement_type: string, status: string): RequirementRow => ({
  id: `req-${requirement_type}`,
  requirement_type,
  title: requirement_type,
  description: null,
  due_date: null,
  priority: 'high',
  status,
  evidence_url: null,
});

const state = vi.hoisted(() => ({
  requirements: [] as RequirementRow[],
}));

const db = vi.hoisted(() => ({
  auth: { getUser: async () => ({ data: { user: { id: 'learner' } } }) },
  from: (table: string) => {
    const rows: Record<string, unknown> = {
      profiles: { full_name: 'QA Learner', phone: '555-0100', onboarding_completed: false, orientation_completed: true },
      onboarding_progress: {
        profile_completed: true,
        profile_completed_at: '2026-12-01T12:00:00Z',
        completed_at: '2026-12-01T12:00:00Z',
        documents_uploaded_at: null,
        status: 'in_progress',
        step: 'documents',
      },
      license_agreement_acceptances: ['enrollment', 'handbook', 'data_sharing', 'mou'].map((agreement_type) => ({
        agreement_type,
        document_version: '1.0',
        accepted_at: '2026-12-01T12:00:00Z',
      })),
      digital_binders: null,
    };
    const dataFor = () => (table === 'enrollment_requirements' ? state.requirements : rows[table]);
    const query: Record<string, unknown> = {
      select: () => query,
      eq: () => query,
      is: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: dataFor(), error: null }),
      then: (resolve: (result: unknown) => unknown) =>
        Promise.resolve({ data: dataFor(), error: null }).then(resolve),
    };
    return query;
  },
}));

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => db }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => db }));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: async () => ({ previewing: false, userId: 'learner' }),
}));
vi.mock('@/lib/enrollments/getUserEnrollments', () => ({
  getUserEnrollments: async () => ({
    error: null,
    enrollments: [{
      source_table: 'program_enrollments',
      enrollment_id: 'enrollment',
      status: 'active',
      program_slug: 'hvac-technician',
      course_id: 'course',
      continue_url: '/lms/courses/course',
    }],
  }),
}));

import { loadLearnerWorkspace } from '@/lib/learner/workspace';

const documentsStep = (workspace: Awaited<ReturnType<typeof loadLearnerWorkspace>>) =>
  workspace.onboardingSteps.find((step) => step.id === 'documents');

beforeEach(() => {
  state.requirements = [];
});

describe('learner workspace — photo requirement never gates progression', () => {
  it('lets a student proceed when ONLY the photo is outstanding', async () => {
    state.requirements = [
      row('government_id', 'pending'),
      row('ssn_card', 'verified'),
      row('hs_diploma_or_ged', 'verified'),
    ];
    const workspace = await loadLearnerWorkspace('learner', 'student');
    expect(documentsStep(workspace)?.status).toBe('complete');
    expect(workspace.nextRequiredAction).toBeNull();
    expect(workspace.onboardingPercent).toBe(100);
    // The photo item stays visible as an outstanding to-do — present in
    // the requirements list, still in its real (unverified) status.
    const photo = workspace.requirements.find((r) => r.requirement_type === 'government_id');
    expect(photo?.status).toBe('pending');
  });

  it('lets a student proceed when the photo is submitted but not yet staff-verified', async () => {
    state.requirements = [
      row('government_id', 'completed'),
      row('ssn_card', 'verified'),
      row('hs_diploma_or_ged', 'verified'),
    ];
    const workspace = await loadLearnerWorkspace('learner', 'student');
    expect(documentsStep(workspace)?.status).toBe('complete');
    expect(workspace.nextRequiredAction).toBeNull();
  });

  it('still blocks on a missing NON-photo requirement', async () => {
    state.requirements = [
      row('government_id', 'verified'),
      row('ssn_card', 'pending'),
      row('hs_diploma_or_ged', 'verified'),
    ];
    const workspace = await loadLearnerWorkspace('learner', 'student');
    expect(documentsStep(workspace)?.status).toBe('missing');
    expect(workspace.nextRequiredAction?.id).toBe('documents');
  });

  it('still holds the step at pending_review for a submitted NON-photo requirement', async () => {
    state.requirements = [
      row('government_id', 'verified'),
      row('ssn_card', 'completed'),
      row('hs_diploma_or_ged', 'verified'),
    ];
    const workspace = await loadLearnerWorkspace('learner', 'student');
    expect(documentsStep(workspace)?.status).toBe('pending_review');
    expect(workspace.nextRequiredAction?.id).toBe('documents');
  });
});
