import { beforeEach, describe, expect, it, vi } from 'vitest';

const HVAC_PROGRAM = '4226f7f6-fbc1-44b5-83e8-b12ea149e4c7';
const EPA_608 = 'd37ae8a2-9297-44d1-83db-fa7ef375b796';

const state = vi.hoisted(() => ({
  attempts: [] as unknown[],
  issued: [] as unknown[],
  uploads: [] as unknown[],
  mappings: [] as unknown[],
  eligiblePrograms: [] as { id: string; label: string }[],
}));

const db = vi.hoisted(() => ({
  auth: { getUser: async () => ({ data: { user: { id: 'learner' } } }) },
  from: (table: string) => {
    const rows: Record<string, unknown> = {
      profiles: { full_name: 'QA Learner', phone: '555-0100', orientation_completed: true },
      onboarding_progress: { profile_completed: true, profile_completed_at: '2026-12-01T12:00:00Z' },
      enrollment_requirements: [{ id: 'requirement', status: 'verified', requirement_type: 'identity', title: 'Identity' }],
      license_agreement_acceptances: ['enrollment', 'handbook', 'data_sharing', 'mou'].map((agreement_type) => ({
        agreement_type,
        document_version: '1.0',
        accepted_at: '2026-12-01T12:00:00Z',
      })),
      digital_binders: null,
      orientation_completions: null,
      handbook_acknowledgments: null,
      credential_attempts: state.attempts,
      learner_credentials: state.issued,
      student_credential_uploads: state.uploads,
      program_credentials: state.mappings,
    };
    const query: Record<string, unknown> = {
      select: () => query,
      eq: () => query,
      is: () => query,
      in: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
      then: (resolve: (result: unknown) => unknown) =>
        Promise.resolve({ data: rows[table] ?? [], error: null }).then(resolve),
    };
    return query;
  },
}));

vi.mock('@/lib/credentials/eligible-programs', () => ({
  getCredentialUploadPrograms: async () => ({ programs: state.eligiblePrograms, error: null }),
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
      program_id: HVAC_PROGRAM,
      program_slug: 'hvac-technician',
      program_title: 'HVAC Technician',
      course_id: 'course',
      continue_url: '/lms/courses/course',
      orientation_completed_at: '2026-12-01T12:00:00Z',
    }],
  }),
}));

import { loadLearnerWorkspace } from '@/lib/learner/workspace';

const credentialStep = (workspace: Awaited<ReturnType<typeof loadLearnerWorkspace>>) =>
  workspace.credentialAlert;

beforeEach(() => {
  state.attempts = [];
  state.issued = [];
  state.uploads = [];
  state.mappings = [];
  state.eligiblePrograms = [{ id: HVAC_PROGRAM, label: 'HVAC Technician' }];
});

describe('workspace credential upload alert', () => {
  it('adds no credential step when no credential is passed on record', async () => {
    const workspace = await loadLearnerWorkspace('learner', 'student');
    expect(credentialStep(workspace)).toBeNull();
    expect(workspace.nextRequiredAction).toBeNull();
  });

  it('shows a separate alert when a pass is on record with no evidence uploaded', async () => {
    state.attempts = [{ program_id: HVAC_PROGRAM, credential_id: EPA_608 }];
    const workspace = await loadLearnerWorkspace('learner', 'student');
    const step = credentialStep(workspace);
    expect(step?.href).toBe('/lms/certification/upload');
    expect(step?.description).toContain('HVAC Technician');
    expect(workspace.nextRequiredAction).toBeNull();
    expect(workspace.onboardingPercent).toBe(100);
  });

  it('attributes an issued credential with no program through the program_credentials mapping', async () => {
    state.issued = [{ program_id: null, credential_id: EPA_608 }];
    state.mappings = [{ credential_id: EPA_608, program_id: HVAC_PROGRAM, is_primary: true }];
    const workspace = await loadLearnerWorkspace('learner', 'student');
    const step = credentialStep(workspace);
    expect(step?.description).toContain('HVAC Technician');
    expect(workspace.nextRequiredAction).toBeNull();
    expect(workspace.onboardingPercent).toBe(100);
  });

  it('directs the learner to support when the passed program is no longer eligible', async () => {
    state.attempts = [{ program_id: HVAC_PROGRAM, credential_id: EPA_608 }];
    state.eligiblePrograms = [{ id: 'another-program', label: 'Another program' }];
    const workspace = await loadLearnerWorkspace('learner', 'student');
    expect(credentialStep(workspace)?.href).toBe('/lms/support');
  });

  it('completes and clears the alert when the exam-result evidence lands', async () => {
    state.attempts = [{ program_id: HVAC_PROGRAM, credential_id: EPA_608 }];
    state.uploads = [{
      program_id: HVAC_PROGRAM,
      upload_type: 'exam_result',
      verification_status: 'approved',
      created_at: '2026-12-09T07:23:26Z',
    }];
    const workspace = await loadLearnerWorkspace('learner', 'student');
    const step = credentialStep(workspace);
    expect(step).toBeNull();
    expect(workspace.nextRequiredAction).toBeNull();
  });
});
