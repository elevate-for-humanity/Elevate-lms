import { beforeEach, expect, it, vi } from 'vitest';
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { renderToStaticMarkup } from 'react-dom/server';
import { BOOKKEEPING_COURSE_ID, BOOKKEEPING_WORKBOOK_SLUG } from '@/lib/lms/bookkeeping-workbook-contract';
import WorkbooksPage from '@/apps/lms/app/workbooks/page';
import WorkbookPage from '@/apps/lms/app/workbooks/[slug]/page';
import ApprenticeWorkbookPage from '@/apps/lms/app/apprentice/workbook/page';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), read: vi.fn(), adminRead: vi.fn(), rpc: vi.fn(), runtime: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mocks.getUser }, from: mocks.read, rpc: mocks.rpc }),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: mocks.adminRead }) }));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: async (_db: unknown, id?: string) => ({ userId: id || '', previewing: false }),
}));
vi.mock('@/lib/apprenticeship/runtime-context', () => ({ resolveApprenticeshipRuntimeContext: mocks.runtime }));
vi.mock('@/lib/lms/theory-clock-scope', () => ({ resolveTheoryClockApplies: async () => false }));
vi.mock('@/components/lms/DigitalWorkbook', () => ({
  default: ({ accountId, workbook }: { accountId: string; workbook: { slug: string } }) =>
    <p>{accountId} — {workbook.slug}</p>,
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error('redirect ' + path); },
  notFound: () => { throw new Error('not found'); },
}));

const book = { slug: BOOKKEEPING_WORKBOOK_SLUG, id: 'book', program_id: 'program', title: 'Bookkeeping', cover_image: '/cover.svg' };
const detail = () => WorkbookPage({ params: Promise.resolve({ slug: book.slug }) });
const apiError = new AuthApiError('rate limited', 429, 'over_request_rate_limit');
const fetchError = new AuthRetryableFetchError('unavailable', 503);
const session = { data: { user: { id: 'fixture-learner' } }, error: null };

function allowVisibleBooks(books: typeof book[]) {
  mocks.read.mockImplementation((name: string) => {
    if (!['digital_workbooks', 'digital_workbook_sections'].includes(name)) throw new Error('Unexpected table: ' + name);
    return {
      select() { return this; },
      eq() { return this; },
      order: async () => ({ data: name === 'digital_workbooks' ? books : [], error: null }),
    };
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.getUser.mockResolvedValue(session);
  mocks.rpc.mockResolvedValue({ data: false, error: null });
  mocks.runtime.mockResolvedValue(null);
  allowVisibleBooks([book]);
});

it.each([
  // My Workbooks sends bookkeeping learners through the single course entry
  // (#3256), so the card links to the course, not the workbook slug.
  ['My Workbooks', WorkbooksPage, apiError, '/lms/courses/' + BOOKKEEPING_COURSE_ID],
  ['bookkeeping detail', detail, fetchError, book.slug],
  ['apprentice workbook', ApprenticeWorkbookPage, fetchError, book.slug],
] as const)('%s preserves a recoverable page error and can render on retry', async (_name, load, error, marker) => {
  mocks.getUser.mockResolvedValue({ data: { user: null }, error });
  await expect(load()).rejects.toThrow('AUTH_VERIFICATION_UNAVAILABLE');
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.adminRead).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
  mocks.getUser.mockResolvedValue(session);
  const html = renderToStaticMarkup(await load());
  expect(html).toContain(marker);
});

it('returns 404 for a currently authenticated learner without the assigned or purchased book using one identity read', async () => {
  allowVisibleBooks([]);
  await expect(detail()).rejects.toThrow('not found');
  expect(mocks.getUser).toHaveBeenCalledTimes(1);
  expect(mocks.read.mock.calls.map(([name]) => name)).toEqual(['digital_workbooks']);
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.adminRead).not.toHaveBeenCalled();
});

it.each([null, new AuthApiError('revoked', 400, 'refresh_token_not_found')])('keeps login for absent or invalid identity', async error => {
  mocks.getUser.mockResolvedValue({ data: { user: null }, error });
  await expect(detail()).rejects.toThrow('redirect /login?redirect=' + encodeURIComponent('/workbooks/' + book.slug));
  expect(mocks.getUser).toHaveBeenCalledTimes(1);
  expect(mocks.read).not.toHaveBeenCalled();
});

it('keeps filters and the selected chapter when the workbook page rechecks an expired session', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const searchParams = Promise.resolve({ section: '2', tag: ['a+b', 'review'] });
  const query = '?section=2&tag=a%2Bb&tag=review';
  await expect(WorkbookPage({ params: Promise.resolve({ slug: book.slug }), searchParams }))
    .rejects.toThrow('redirect /login?redirect=' + encodeURIComponent('/workbooks/' + book.slug + query));
  await expect(WorkbooksPage({ searchParams }))
    .rejects.toThrow('redirect /login?redirect=' + encodeURIComponent('/workbooks' + query));
});

