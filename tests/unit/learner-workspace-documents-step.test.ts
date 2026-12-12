import { beforeEach, describe, expect, it, vi } from 'vitest';

// Documents-step contract for the enrollment-requirements root fix
// (2026-12-08). The workspace reads the materialized enrollment_requirements
// rows; the companion migration (20261208191500) guarantees a new enrollment
// in a configured program HAS rows from the moment it is created. These
// tests pin the readings those rows must produce:
//   - a brand-new (document-incomplete) student reads 'missing' with the
//     real count — never 'blocked / staff are setting up the checklist';
//   - a document-complete student reads 'complete';
//   - a submitted-but-unverified student reads 'pending_review';
//   - the zero-row state keeps its previous reading (it is now reachable
//     only for programs with no document checklist configured at all).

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

// The four required types the creation trigger materializes for
// barber-apprenticeship, in their initial state.
const freshEnrollmentRows = () => [
  row('government_id', 'pending'),
  row('proof_of_age', 'pending'),
  row('proof_of_address', 'pending'),
  row('high_school_diploma', 'pending'),
];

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
      license_agreement_acceptances: ['enrollment', 'handbook', 'data_sharing', 'mou', 'apprenticeship_agreement'].map((agreement_type) => ({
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
      program_slug: 'barber-apprenticeship',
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

describe('learner workspace — documents step readings for materialized requirements', () => {
  it('a new document-incomplete student reads missing, never staff-blocked', async () => {
    state.requirements = freshEnrollmentRows();
    const workspace = await loadLearnerWorkspace('learner', 'student');
    const step = documentsStep(workspace);
    expect(step?.status).toBe('missing');
    expect(step?.description).toContain('still need attention');
    expect(step?.description).not.toContain('setting up the document checklist');
    expect(workspace.nextRequiredAction?.id).toBe('documents');
    // All four materialized items stay visible as the student's upload list.
    expect(workspace.requirements).toHaveLength(4);
  });

  it('a document-complete student reads complete', async () => {
    state.requirements = freshEnrollmentRows().map((r) => ({ ...r, status: 'verified' }));
    const workspace = await loadLearnerWorkspace('learner', 'student');
    expect(documentsStep(workspace)?.status).toBe('complete');
    expect(workspace.nextRequiredAction).toBeNull();
    expect(workspace.onboardingPercent).toBe(100);
  });

  it('a student with a submitted, unverified document reads pending_review', async () => {
    state.requirements = freshEnrollmentRows().map((r) =>
      r.requirement_type === 'proof_of_age' ? { ...r, status: 'completed' } : { ...r, status: 'verified' },
    );
    const workspace = await loadLearnerWorkspace('learner', 'student');
    expect(documentsStep(workspace)?.status).toBe('pending_review');
    expect(workspace.nextRequiredAction?.id).toBe('documents');
  });

  it('the zero-row state keeps its previous reading (unconfigured program only)', async () => {
    state.requirements = [];
    const workspace = await loadLearnerWorkspace('learner', 'student');
    const step = documentsStep(workspace);
    expect(step?.status).toBe('blocked');
    expect(step?.description).toContain('setting up the document checklist');
  });
});
