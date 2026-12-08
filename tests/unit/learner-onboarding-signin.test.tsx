import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  assign: vi.fn(), fetch: vi.fn(), tables: [] as string[],
  enrollments: [] as Record<string, unknown>[],
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({
  from(table: string) {
    state.tables.push(table);
    if (table === 'applications') throw new Error('Unrelated application must not choose the enrolled program home');
    const filters: Array<[string, unknown[]]> = [];
    const query: any = {
      select: () => query, eq: () => query, or: () => query, order: () => query, limit: () => query,
      in(field: string, values: unknown[]) { filters.push([field, values]); return query; },
      maybeSingle: async () => ({ data: { role: 'student', portal_type: 'healthcare', onboarding_completed: false }, error: null }),
      then(resolve: (result: unknown) => unknown) {
        const data = table === 'program_enrollments'
          ? state.enrollments.filter(row => filters.every(([field, values]) => values.includes(row[field])))
          : [];
        return Promise.resolve({ data, error: null }).then(resolve);
      },
    };
    return query;
  },
}) }));

import LoginPage from '@/apps/lms/app/login/page';
import { LMS_HOST } from '@/lib/routing/portal-map';
import { siteUrls } from '@/lib/utils/site-urls';

const realWindow = window;
let currentUrl: URL;
beforeEach(() => {
  vi.clearAllMocks();
  state.tables = [];
  state.enrollments = [{ program_slug: 'bookkeeping', status: 'pending', enrollment_state: 'onboarding' }];
  currentUrl = new URL('/login', siteUrls.app);
  vi.stubGlobal('window', new Proxy(realWindow, {
    get: (target, key) => key === 'location'
      ? { href: currentUrl.href, search: currentUrl.search, hash: currentUrl.hash,
          origin: currentUrl.origin, pathname: currentUrl.pathname, assign: state.assign }
      : Reflect.get(target, key),
  }));
  vi.stubGlobal('fetch', state.fetch);
  state.fetch.mockImplementation(async (url: string) => Response.json(
    url === '/api/auth/me?include=portal'
      ? { user: { id: 'learner' }, profile: { role: 'student', portal_type: 'healthcare', onboarding_completed: false }, secondaryRoles: [] }
      : { success: true, user: { id: 'learner' } },
  ));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function signIn() {
  render(<LoginPage />);
  const submit = await screen.findByRole('button', { name: 'Sign in' });
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'learner@example.invalid' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fixture-password' } });
  fireEvent.submit(submit.closest('form')!);
  await waitFor(() => expect(state.assign).toHaveBeenCalledTimes(1));
}

describe('authorized onboarding after ordinary password sign-in', () => {
  it('uses the pending Bookkeeping enrollment instead of an old healthcare profile or another application', async () => {
    await signIn();
    expect(state.assign).toHaveBeenCalledWith(`${LMS_HOST}/onboarding/learner`);
    expect(state.tables).toContain('program_enrollments');
    expect(state.tables).not.toContain('applications');
  });
  it('resumes the permanent checklist link through the real role-compatible redirect resolver', async () => {
    currentUrl.searchParams.set('redirect', '/onboarding/learner');
    await signIn();
    expect(state.assign).toHaveBeenCalledWith(`${siteUrls.app}/onboarding/learner`);
    expect(state.tables).not.toContain('applications');
  });
  it('does not select a revoked onboarding enrollment as the default home', async () => {
    state.enrollments[0].revoked_at = '2026-12-02T12:00:00Z';
    await signIn();
    expect(state.assign).toHaveBeenCalledWith(`${LMS_HOST}/lms/dashboard`);
  });
});

describe('workbook section after password sign-in', () => {
  it.each([
    ['/workbooks/bookkeeping?view=review', '#section-2', '/workbooks/bookkeeping?view=review#section-2'],
    ['/workbooks/bookkeeping?view=review#section-chapter-b', '#section-2', '/workbooks/bookkeeping?view=review#section-chapter-b'],
    ['/workbooks/bookkeeping?view=review', '#access_token=sensitive', '/workbooks/bookkeeping?view=review'],
    ['/onboarding/learner', '#section-2', '/onboarding/learner'],
  ])('resumes %s with only its applicable section fragment', async (requested, inherited, expected) => {
    currentUrl.searchParams.set('redirect', requested);
    currentUrl.hash = inherited;
    await signIn();
    expect(state.assign).toHaveBeenCalledWith(LMS_HOST + expected);
  });
});

it('opens the emailed bookkeeping workbook using the session received by the LMS', async () => {
  const path = '/workbooks/intuit-bookkeeping-guided-practice';
  currentUrl.searchParams.set('redirect', path);
  await signIn();
  expect(state.assign).toHaveBeenCalledWith(LMS_HOST + path);
  expect(state.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/signin', '/api/auth/me?include=portal']);
  expect(state.tables).toEqual([]);
});

it('stays on sign-in if the browser cookie belongs to a different account', async () => {
  currentUrl.searchParams.set('redirect', '/workbooks/intuit-bookkeeping-guided-practice');
  state.fetch.mockResolvedValueOnce(Response.json({ success: true, user: { id: 'learner' } }))
    .mockResolvedValueOnce(Response.json({ user: { id: 'other' }, profile: { role: 'student' }, secondaryRoles: [] }));
  render(<LoginPage />);
  const submit = await screen.findByRole('button', { name: 'Sign in' });
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'learner@example.invalid' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fixture-password' } });
  fireEvent.submit(submit.closest('form')!);
  await screen.findByRole('alert');
  expect(state.assign).not.toHaveBeenCalled();
  expect(state.tables).toEqual([]);
});

it.each([['preview-course', true], ['other-course', false], [undefined, false]] as const)(
  'staff-only sign-in preserves a matching authorized preview (%s)', async (previewCourseId, matches) => {
    const lesson = '/lms/courses/preview-course/lessons/intro?view=review';
    currentUrl = new URL('/login', 'https://app.elevateforhumanity.org');
    currentUrl.searchParams.set('redirect', lesson);
    state.fetch.mockResolvedValueOnce(Response.json({ success: true, user: { id: 'staff' } }))
      .mockResolvedValueOnce(Response.json({
        user: { id: 'staff' }, profile: { role: 'staff' }, secondaryRoles: [], previewCourseId,
      }));
    await signIn();
    if (matches) expect(state.assign).toHaveBeenCalledWith(currentUrl.origin + lesson);
    else expect(state.assign.mock.calls[0][0]).not.toContain('/lms/courses/preview-course');
  },
);
