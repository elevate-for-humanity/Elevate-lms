import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ApprenticeDocumentsPage from '@/apps/lms/app/apprentice/documents/page';

const state = vi.hoisted(() => ({
  programSlug: 'barber-apprenticeship',
  documents: [] as Record<string, unknown>[],
  requirements: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'learner' } } }) },
  }),
}));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: async () => ({ userId: 'learner', previewing: false }),
}));
vi.mock('@/lib/portal/resolve-apprentice-program', () => ({
  resolveApprenticeProgramSlug: async () => state.programSlug,
}));
vi.mock('@/apps/lms/app/apprentice/documents/UploadDocuments', () => ({
  default: () => <p>Upload controls</p>,
}));
vi.mock('@/components/lms/AgreementAcceptanceButton', () => ({
  AgreementAcceptanceButton: () => <button>Sign apprenticeship agreement</button>,
}));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      let enrollmentUserId: string | null = null;
      const rows = () => {
        const source =
          table === 'apprentice_document_types'
            ? state.requirements
            : table === 'documents'
              ? state.documents
              : table === 'program_enrollments'
                ? [{ user_id: 'learner', status: 'active', funding_source: 'self_pay' }]
              : [
                  {
                    user_id: 'learner',
                    agreement_type: 'apprenticeship_agreement',
                    document_version: '1.0',
                    accepted_at: '2026-11-01T12:00:00Z',
                  },
                ];
        return source.filter((row) =>
          filters.every(([key, value]) => row[key] === value) &&
          (enrollmentUserId === null || row.user_id === enrollmentUserId || row.student_id === enrollmentUserId),
        );
      };
      const query: any = {
        select: () => query,
        order: () => query,
        or: (expression: string) => {
          expect(table).toBe('program_enrollments');
          expect(expression).toBe('user_id.eq.learner,student_id.eq.learner');
          enrollmentUserId = 'learner';
          return query;
        },
        eq: (key: string, value: unknown) => {
          filters.push([key, value]);
          return query;
        },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (result: unknown) => unknown) =>
          Promise.resolve({ data: rows(), error: null }).then(resolve),
      };
      return query;
    },
  }),
}));

beforeEach(() => {
  state.documents = [
    {
      user_id: 'learner',
      document_type: 'government_id',
      status: 'approved',
      file_name: 'photo-id.jpg',
    },
    {
      user_id: 'learner',
      document_type: 'social_security_card',
      status: 'verified',
      file_name: 'ssn.jpg',
    },
  ];
});
afterEach(cleanup);

describe.each([
  'barber-apprenticeship',
  'cosmetology-apprenticeship',
  'esthetician-apprenticeship',
  'nail-technician-apprenticeship',
])('%s document checklist page', (programSlug) => {
  beforeEach(() => {
    state.programSlug = programSlug;
    state.requirements = [
      {
        id: 'government-id',
        name: 'Government ID',
        document_type: 'government_id',
        is_required: true,
      },
      {
        id: 'ssn-id',
        name: 'Social Security Card or ITIN Letter',
        document_type: 'social_security_card',
        is_required: true,
      },
      {
        id: 'transfer-id',
        name: 'Transfer Hours Documentation (if applicable)',
        document_type: 'transfer_hours_documentation',
        is_required: false,
      },
      {
        id: 'itin-id',
        name: 'ITIN Documentation (if no SSN)',
        document_type: 'itin_documentation',
        is_required: false,
      },
    ].map((requirement) => ({ ...requirement, program_slug: programSlug }));
  });

  it('removes absent optional cards while confirming the completed required checklist', async () => {
    render(await ApprenticeDocumentsPage());

    expect(screen.getByRole('heading', { name: 'Government ID' })).toBeInTheDocument();
    expect(
      screen.getByText(/The required upload and the apprenticeship agreement are complete/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Transfer Hours Documentation (if applicable)')).toBeNull();
    expect(screen.queryByText('ITIN Documentation (if no SSN)')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Upload Social Security Card or ITIN Letter' })).toBeNull();
    expect(screen.queryByText('Missing — upload')).toBeNull();
    expect(screen.getByRole('link', { name: 'Return to dashboard' })).toHaveAttribute(
      'href',
      '/apprentice',
    );
  });

  it('retains submitted optional evidence in collapsed history without making it a missing task', async () => {
    state.documents.push(
      {
        user_id: 'learner',
        document_type: 'itin_documentation',
        status: 'pending',
        file_name: 'new-copy.pdf',
      },
      {
        user_id: 'learner',
        document_type: 'itin_documentation',
        status: 'approved',
        file_name: 'accepted-letter.pdf',
      },
    );
    render(await ApprenticeDocumentsPage());

    const submittedEvidence = screen.getByText(/accepted-letter\.pdf/);
    const history = submittedEvidence.closest('details');
    expect(history).not.toBeNull();
    expect(history).not.toHaveAttribute('open');
    expect(screen.queryByText(/new-copy\.pdf/)).toBeNull();
    expect(screen.queryByText('Transfer Hours Documentation (if applicable)')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Upload Social Security Card or ITIN Letter' })).toBeNull();
    expect(screen.queryByText('Missing — upload')).toBeNull();
    expect(
      screen.getByText(/The required upload and the apprenticeship agreement are complete/),
    ).toBeInTheDocument();
  });

  it('continues to flag an actually missing required document', async () => {
    state.documents = state.documents.filter(
      (document) => document.document_type !== 'government_id',
    );
    render(await ApprenticeDocumentsPage());

    expect(screen.getByText(/Action required: 1 required item incomplete/)).toBeInTheDocument();
    expect(screen.getByText('Missing — upload')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upload Government ID' })).toBeInTheDocument();
    expect(screen.queryByText('Transfer Hours Documentation (if applicable)')).toBeNull();
    expect(screen.queryByText('ITIN Documentation (if no SSN)')).toBeNull();
  });
});
