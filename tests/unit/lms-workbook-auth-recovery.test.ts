// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';

const state = vi.hoisted(() => ({ getUser: vi.fn(), hasCookie: true }));
vi.mock('@/lib/supabase/middleware', () => ({
  hasSupabaseAuthCookie: () => state.hasCookie,
  createMiddlewareSupabaseClient: () => ({ auth: { getUser: state.getUser } }),
}));
import { middleware } from '@/apps/lms/middleware';
import { LEGACY_LMS_ORIGIN } from '@/lib/routing/lms-host';
import { LMS_HOST } from '@/lib/routing/portal-map';

const workbook = '/workbooks/intuit-bookkeeping-guided-practice';
const request = (path = workbook, origin = LMS_HOST) => new NextRequest(new URL(path, origin));
beforeEach(() => { state.getUser.mockReset(); state.hasCookie = true; });

it.each([
  { path: workbook, error: new AuthRetryableFetchError('refresh throttled', 429) },
  { path: workbook, error: new AuthApiError('verification throttled', 429, 'over_request_rate_limit') },
  { path: workbook, error: new AuthRetryableFetchError('provider timeout', 0) },
  { path: '/lms/courses/bookkeeping', error: new AuthRetryableFetchError('provider unavailable', 503) },
])('retains $path through provider failure and recovery', async ({ path, error }) => {
  state.getUser.mockResolvedValueOnce({ data: { user: null }, error });
  const unavailable = await middleware(request(path));
  expect(unavailable.status).toBe(503);
  expect(unavailable.headers.get('location')).toBeNull();
  expect(unavailable.headers.get('x-middleware-next')).toBeNull();
  expect(unavailable.headers.get('retry-after')).toBe('30');
  expect(unavailable.headers.get('cache-control')).toContain('no-store');
  expect(unavailable.cookies.getAll().filter(cookie => cookie.name.startsWith('sb-'))).toHaveLength(0);
  state.getUser.mockResolvedValueOnce({ data: { user: { id: 'authorized-learner' } }, error: null });
  const recovered = await middleware(request(path));
  expect(recovered.headers.get('x-middleware-next')).toBe('1');
  expect(recovered.headers.get('location')).toBeNull();
});

it('retains a legacy workbook during verification outages and transfers a legacy course to the same path before verifying', async () => {
  const course = '/lms/courses/bookkeeping';
  state.getUser.mockResolvedValue({ data: { user: null }, error: new AuthRetryableFetchError('timeout', 503) });
  const moved = await middleware(request(course, LEGACY_LMS_ORIGIN));
  expect(moved.headers.get('location')).toBe(LMS_HOST + course);
  expect(state.getUser).not.toHaveBeenCalled();
  expect((await middleware(new NextRequest(moved.headers.get('location')!))).status).toBe(503);
  const kept = await middleware(request(workbook, LEGACY_LMS_ORIGIN));
  expect(kept.status).toBe(503);
  expect(kept.headers.get('location')).toBeNull();
});

it('still redirects permanently invalid sessions to login with the workbook return path', async () => {
  state.getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError('invalid refresh', 400, 'refresh_token_not_found') });
  const result = await middleware(request());
  expect(result.status).toBe(307);
  expect(new URL(result.headers.get('location')!).searchParams.get('redirect')).toBe(workbook);
});

it('does not call authentication for an anonymous workbook request', async () => {
  state.hasCookie = false;
  const result = await middleware(request());
  expect(result.status).toBe(307);
  expect(state.getUser).not.toHaveBeenCalled();
});
