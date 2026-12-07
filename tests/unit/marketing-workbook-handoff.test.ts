// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { middleware as marketing } from '@/apps/marketing/middleware';
import { middleware as lms } from '@/apps/lms/middleware';
import { LMS_HOST, MARKETING_HOST } from '@/lib/routing/portal-map';
import { preserveLegacyWorkbookOrigin } from '@/lib/routing/lms-host';

vi.mock('@/lib/supabase/middleware', () => ({
  hasSupabaseAuthCookie: () => false,
  createMiddlewareSupabaseClient: vi.fn(),
}));

function request(origin: string, path: string, method = 'GET') {
  return new NextRequest(new URL(path, origin), {
    method, headers: { host: new URL(origin).host },
  });
}

describe('learner workbook links on the public Marketing site', () => {
  it.each([
    ['/workbooks', 'GET'],
    ['/workbooks/intuit-bookkeeping-guided-practice?section=4&view=study', 'GET'],
    ['/workbooks/hvac-epa608-guided-practice/?section=1&tag=a%2Bb', 'HEAD'],
  ])('resumes %s on the LMS with %s and preserves its login return', async (path, method) => {
    const handoff = await marketing(request(MARKETING_HOST, path, method));
    expect(handoff.status).toBe(307);
    expect(handoff.headers.get('location')).toBe(LMS_HOST + path);
    expect(handoff.headers.get('cache-control')).toContain('no-store');
    const permission = await lms(request(LMS_HOST, path, method));
    expect(permission.status).toBe(307);
    const login = new URL(permission.headers.get('location')!);
    expect(login.origin).toBe(LMS_HOST);
    expect(login.pathname).toBe('/login');
    expect(login.searchParams.get('redirect')).toBe(path);
  });

  it('keeps the existing apex-to-www canonical redirect on a workbook request', async () => {
    const path = '/workbooks/intuit-bookkeeping-guided-practice?section=2';
    const first = await marketing(request('https://elevateforhumanity.org', path));
    expect(first.status).toBe(308);
    expect(first.headers.get('location')).toBe(MARKETING_HOST + path);
    const next = await marketing(request(MARKETING_HOST, path));
    expect(next.headers.get('location')).toBe(LMS_HOST + path);
  });

  it('leaves the public Store workbook catalog on Store', async () => {
    const path = '/store/workbooks?filter=hvac';
    const res = await marketing(request(MARKETING_HOST, path));
    expect(res.headers.get('location')).toBe('https://store.elevateforhumanity.org' + path);
  });

  it('preserves workbook paths on a custom tenant site', async () => {
    const res = await marketing(request('https://school.example.org', '/workbooks/bookkeeping'));
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-rewrite')).toContain('school.example.org');
  });

  it.each([
    ['/workbooks/bookkeeping', 'POST'], ['/workbooks/bookkeeping', 'OPTIONS'],
    ['/workbooks/bookkeeping/sections', 'GET'], ['/workbooks-archive', 'GET'],
  ])('leaves %s %s outside the learner navigation handoff', async (path, method) => {
    const res = await marketing(request(MARKETING_HOST, path, method));
    expect(res.headers.get('location')).toBeNull();
  });

  it('does not redirect Marketing deployment hosts to the production LMS', async () => {
    const result = await marketing(request('https://preview.run.app', '/workbooks/bookkeeping'));
    expect(result.headers.get('location')).toBeNull();
  });
});

describe('learner content links on the retired LMS host', () => {
  const oldHost = 'https://app.elevateforhumanity.org';
  const workbook = '/workbooks/intuit-bookkeeping-guided-practice?view=study&tag=a%2Bb';
  const course = '/lms/courses/intuit-bookkeeping-professional';

  it.each(['GET', 'HEAD'])('preserves legacy %s workbook navigation for browser-only drafts', async (method) => {
    const handoff = await lms(request(oldHost, workbook, method));
    expect(handoff.status).toBe(307);
    const signIn = new URL(handoff.headers.get('location')!);
    expect(signIn.origin).toBe(oldHost);
    expect(signIn.searchParams.get('redirect')).toBe(workbook);
    const login = await lms(request(oldHost, signIn.pathname + signIn.search));
    expect(login.headers.get('location')).toBeNull();
  });

  it('goes back to the draft origin with the saved section anchor after successful sign-in', () => {
    const destination = LMS_HOST + workbook + '#section-bookkeeping';
    expect(preserveLegacyWorkbookOrigin(destination, oldHost, LMS_HOST)).toBe(oldHost + workbook + '#section-bookkeeping');
    expect(preserveLegacyWorkbookOrigin(destination, LMS_HOST, LMS_HOST)).toBe(destination);
    expect(preserveLegacyWorkbookOrigin(LMS_HOST + course, oldHost, LMS_HOST)).toBe(LMS_HOST + course);
  });

  it('moves an explicit canonical workbook return before credentials are entered', async () => {
    const destination = LMS_HOST + workbook + '#section-bookkeeping';
    const path = '/login?redirect=' + encodeURIComponent(destination);
    const handoff = await lms(request(oldHost, path));
    expect(handoff.headers.get('location')).toBe(LMS_HOST + path);
  });

  it.each([oldHost, 'https://foreign.example.org'])('does not hand off a workbook return on %s', async (host) => {
    const path = '/login?redirect=' + encodeURIComponent(host + workbook);
    const response = await lms(request(oldHost, path));
    expect(response.headers.get('location')).toBeNull();
  });

  it.each([oldHost, LMS_HOST])('moves a supported absolute course return on %s', async (host) => {
    const path = '/login?next=' + encodeURIComponent(host + course);
    const handoff = await lms(request(oldHost, path));
    expect(handoff.headers.get('location')).toBe(LMS_HOST + path);
  });

  it.each([course, course + '/lessons/verified-lesson?from=course'])('moves %s before course authentication', async (path) => {
    const handoff = await lms(request(oldHost, path));
    expect(handoff.status).toBe(307);
    expect(handoff.headers.get('location')).toBe(LMS_HOST + path);
    const permission = await lms(request(LMS_HOST, path));
    expect(new URL(permission.headers.get('location')!).searchParams.get('redirect')).toBe(path);
  });

  it('preserves the full course return destination on a bookmarked sign-in', async () => {
    const path = '/login?next=' + encodeURIComponent(course + '?from=catalog');
    const handoff = await lms(request(oldHost, path));
    expect(handoff.status).toBe(307);
    expect(handoff.headers.get('location')).toBe(LMS_HOST + path);
  });

  it('leaves an unrelated LMS sign-in on its current host', async () => {
    const response = await lms(request(oldHost, '/login?redirect=%2Flms%2Fdashboard'));
    expect(response.headers.get('location')).toBeNull();
  });
});
