// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { ProgramHolderWorkspaceView } from '@/components/program-holder/ProgramHolderWorkspaceView';
import StandardStudentApplicationPage from '@/apps/marketing/app/apply/student/form/page';

vi.mock('@/lib/program-holder/workspace', () => ({
  getProgramHolderWorkspace: vi.fn(),
  getProgramHolderWorkspaceWithOnlineStudy: vi.fn(),
}));
vi.mock('@/lib/enrollment/paid-application', () => ({ verifyPaidApplication: vi.fn() }));
vi.mock('@/apps/marketing/app/apply/student/StudentApplicationForm', () => ({
  default: () => null,
}));

vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn() }));
vi.mock('@/lib/program-registry', () => ({ resolveSlug: (slug: string) => slug }));
vi.mock('@/components/program-holder/PartnerFormsLibrary', () => ({
  PartnerFormsLibrary: () => null,
}));
vi.mock('@/components/program-holder/GuidedW9Form', () => ({ GuidedW9Form: () => null }));
vi.mock('@/components/program-holder/ProgramHolderOnlineStudy', () => ({
  ProgramHolderOnlineStudy: () => null,
}));
vi.mock('@/components/learner/ProgramSyllabusReader', () => ({ default: () => null }));
vi.mock('@/components/learner/CourseSyllabus', () => ({ default: () => null }));
vi.mock('@/components/program-holder/ProgramHolderDocumentUpload', () => ({
  ProgramHolderDocumentUpload: () => null,
}));
vi.mock('@/components/program-holder/ProgramHolderPaymentAddendum', () => ({
  ProgramHolderPaymentAddendum: () => null,
}));

function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node?.props) return [];
  return [node, ...elements(node.props.children)];
}

async function documentRows(hvac: boolean, documents: unknown[] = []) {
  const workspace = new Proxy<any>(
    {
      mode: 'holder',
      holder: { id: 'h', features: {} },
      profile: { role: 'program_holder' },
      programs: hvac ? [{ slug: 'hvac-technician' }] : [],
      documents,
    },
    { get: (value, key) => (key in value ? value[key] : []) },
  );
  const page: any = await ProgramHolderWorkspaceView({ section: 'documents', workspace });
  return elements(page.type(page.props)).filter(
    (row) =>
      row.type === 'div' &&
      row.props.className?.includes('flex-wrap items-center gap-3 rounded-xl border p-4'),
  );
}

it.each([
  [false, 'Approved program syllabus and training plan'],
  [true, 'Approved HVAC syllabus and training plan'],
])('shows the applicable missing syllabus for HVAC=%s', async (hvac, label) => {
  const rows = await documentRows(Boolean(hvac));
  const syllabusRow = rows.find((row) => elements(row).some((el) => el.props.children === label));
  expect(elements(syllabusRow).some((el) => el.props.children === 'Missing — not on file')).toBe(
    true,
  );
});

it('links the approved version and presents its rejected replacement with its own status', async () => {
  const rows = await documentRows(false, [
    { id: 'new', document_type: 'business_registration', file_url: 'path/new', status: 'rejected' },
    { id: 'old', document_type: 'business_registration', file_url: 'path/old', status: 'approved' },
  ]);
  for (const [id, status] of [
    ['old', 'Approved'],
    ['new', 'Changes requested'],
  ]) {
    const row = rows.find((row) =>
      elements(row).some(
        (el) => el.props.href === '/api/program-holder/documents/' + id + '/download',
      ),
    );
    expect(elements(row).some((el) => el.props.children === status)).toBe(true);
  }
});

it('preserves no-deposit CNA sponsorship on the application and does not offer a switch that discards it', async () => {
  const page = await StandardStudentApplicationPage({
    searchParams: Promise.resolve({
      program: 'cna',
      intent: 'enrollment',
      funding: 'agency_funding',
    }),
  });
  const all = elements(page);
  expect(
    all.some(
      (el) =>
        el.props.initialFundingSource === 'agency_funding' ||
        el.props.initialFunding === 'agency_funding',
    ),
  ).toBe(true);
  expect(
    all.some((el) => typeof el.props.href === 'string' && el.props.href.includes('/interview')),
  ).toBe(false);
});
