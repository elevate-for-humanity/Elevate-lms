// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
const state = vi.hoisted(() => ({
  holder: {} as Record<string, any>,
  writes: vi.fn(),
  uploads: vi.fn(),
  role: vi.fn(),
}));
function database() {
  return {
    storage: { from: () => ({ upload: state.uploads }) },
    from(table: string) {
      let single = false;
      const query: any = {};
      for (const method of ['select', 'is', 'eq', 'in', 'not', 'order', 'limit'])
        query[method] = () => query;
      query.update = (payload: unknown) => {
        state.writes(payload);
        return query;
      };
      query.maybeSingle = () => {
        single = true;
        return query;
      };
      query.then = (resolve: any) =>
        Promise.resolve({
          data:
            table === 'program_holders'
              ? single
                ? { ...state.holder }
                : [{ ...state.holder }]
              : single
                ? null
                : [],
          error: null,
        }).then(resolve);
      return query;
    },
  };
}
vi.mock('@/lib/config/platform-config', () => ({
  PLATFORM_DEFAULTS: { orgName: 'Elevate for Humanity' },
}));
vi.mock('lucide-react', () => ({
  FileSignature: () => null,
  CheckCircle: () => null,
  XCircle: () => null,
  ArrowLeft: () => null,
  ExternalLink: () => null,
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => database() }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_name: string, fn: unknown) => fn }));
vi.mock('@/lib/with-auth', () => ({
  withAuth: (callback: any) => (req: Request) => callback(req, { user: { id: 'admin' } }),
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/admin/audit-log', () => ({
  logAdminAudit: async () => {},
  AdminAction: { MOU_COUNTERSIGNED: 'mou' },
}));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: state.role }));
vi.mock('@/lib/auth/require-program-holder', () => ({
  requireProgramHolder: async () => ({
    mode: 'holder',
    user: { id: 'account' },
    holderId: 'holder',
    db: database(),
  }),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => database() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Error(url);
  },
  notFound: () => {
    throw Error('404');
  },
}));
vi.mock('@/components/ui/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/components/documents', () => ({
  DocumentSignatureBlock: () => <button>Sign current agreement</button>,
}));
vi.mock('@/components/program-holder/ProgramHolderPaymentAddendum', () => ({
  ProgramHolderPaymentAddendum: () => null,
}));
vi.mock('@/components/program-holder/PrintDocumentControl', () => ({
  PrintDocumentControl: () => null,
}));
import { GET as listHolders } from '@/apps/admin/app/api/admin/program-holders/route';
import { POST as countersign } from '@/apps/admin/app/api/admin/program-holders/mou/countersign/route';
import SignPage from '@/apps/lms/app/program-holder/sign-mou/page';
import CountersignPage from '@/apps/admin/app/program-holders/[id]/countersign-mou/page';

function findForm(node: any): any {
  if (Array.isArray(node)) return node.map(findForm).find(Boolean);
  return node?.type === 'form' ? node : node?.props && findForm(node.props.children);
}

beforeEach(() => {
  vi.clearAllMocks();
  state.holder = {
    id: 'holder',
    user_id: 'account',
    organization_name: 'Test school',
    approved_at: '2026-11-01',
    status: 'approved',
    mou_signed: true,
    mou_signed_at: '2026-11-02T00:00:00Z',
    mou_holder_signed_at: null,
    mou_status: 'signed',
    mou_admin_signed_at: null,
    updated_at: null,
    features: {},
  };
});
it('offers a legacy holder a verified new signature while preserving the old date', async () => {
  const markup = renderToStaticMarkup(await SignPage());
  expect(markup).toContain('Sign current agreement');
  expect(markup).toContain('earlier agreement date');
  expect(markup).not.toContain('Your Program Holder MOU is recorded as signed');
  expect(state.writes).not.toHaveBeenCalled();
});
it('sends an executed legacy agreement to reconciliation without reopening signing', async () => {
  state.holder.mou_admin_signed_at = '2026-11-03T00:00:00Z';
  state.holder.mou_status = 'fully_executed';
  const markup = renderToStaticMarkup(await SignPage());
  expect(markup).toContain('reconcile the original holder signature');
  expect(markup).not.toContain('Sign current agreement');
});
it.each(['timestamp', 'receipt', 'account agreement version'])(
  'rejects the original form if the %s changes before submission',
  async (change) => {
    state.holder.mou_holder_signed_at = '2026-12-01T12:00:00Z';
    state.holder.features = {
      program_holder_mou_receipt: {
        version: '3.0-holder',
        acceptance_id: 'old',
        signed_at: state.holder.mou_holder_signed_at,
      },
    };
    const view = await CountersignPage({
      params: Promise.resolve({ id: 'holder' }),
      searchParams: Promise.resolve({}),
    });
    const form = findForm(view);
    expect(form).toBeTruthy();
    if (change === 'timestamp') state.holder.mou_holder_signed_at = '2026-12-02T12:00:00Z';
    if (change === 'receipt')
      state.holder.features.program_holder_mou_receipt.acceptance_id = 'new';
    if (change === 'account agreement version')
      state.holder.features.program_holder_mou_receipt.version = 'replacement-version';
    await expect(form.props.action()).rejects.toThrow(/agreement\+changed/i);
    expect(state.role).toHaveBeenCalledTimes(2);
    expect(state.writes).not.toHaveBeenCalled();
  },
);

it('rejects a stale API review before uploading a signature or writing a holder', async () => {
  state.holder.mou_holder_signed_at = '2026-12-01T12:00:00Z';
  state.holder.features = {
    program_holder_mou_receipt: { version: '3.0-holder', acceptance_id: 'first' },
  };
  const listed = await listHolders(
    new Request('https://example.test/api/admin/program-holders') as any,
  );
  const payload = await listed.json();
  const rows = Array.isArray(payload) ? payload : payload.holders;
  const reviewedAgreement = rows[0].reviewedAgreement;
  expect(typeof reviewedAgreement).toBe('string');
  state.holder.features.program_holder_mou_receipt.acceptance_id = 'replacement';
  const response = await countersign(
    new Request('https://example.test/api/admin/program-holders/mou/countersign', {
      method: 'POST',
      body: JSON.stringify({
        programHolderId: 'holder',
        name: 'Reviewer',
        signatureDataUrl: 'data:image/png;base64,aA==',
        reviewedAgreement,
      }),
    }) as any,
  );
  expect(response.status).toBe(409);
  expect(state.uploads).not.toHaveBeenCalled();
  expect(state.writes).not.toHaveBeenCalled();
});
