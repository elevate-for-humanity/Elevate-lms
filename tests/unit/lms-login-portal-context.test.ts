// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/api', () => ({ withErrorHandling: (handler: unknown) => handler }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_: string, handler: unknown) => handler }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser }, from: mocks.from }) }));
import { createPortalPreviewHandoff } from '@/lib/admin/portal-preview-handoff';
import { COURSE_PREVIEW_COOKIE } from '@/lib/admin/course-preview-cookie';
import { GET } from '@/apps/lms/app/api/auth/me/route';

const request = () => new NextRequest('https://lms.elevateforhumanity.org/api/auth/me?include=portal&user_id=other');
const eq = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'verified' } }, error: null });
  mocks.from.mockImplementation((table: string) => ({
    select: () => ({ eq: (column: string, id: string) => {
      eq(table, column, id);
      return table === 'profiles'
        ? { maybeSingle: async () => ({ data: { role: 'student' }, error: null }) }
        : Promise.resolve({ data: [{ roles: { name: 'employer' } }], error: null });
    } }),
  }));
});

describe('LMS sign-in portal context', () => {
  it('reads profile and secondary roles only for the verified cookie identity', async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ success: true, user: { id: 'verified' }, profile: { role: 'student' }, secondaryRoles: ['employer'] });
    expect(eq.mock.calls).toEqual([['profiles', 'id', 'verified'], ['user_roles', 'user_id', 'verified']]);
  });
  it.each([[null, 401], [{ status: 503 }, 503]])('keeps private data closed when identity is unavailable', async (error, status) => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error });
    expect((await GET(request())).status).toBe(status);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('does not invent a missing profile or empty role list on a database failure', async () => {
    mocks.from.mockImplementation(() => ({ select: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: null, error: { message: 'read unavailable' } }),
    }) }) }));
    expect((await GET(request())).status).toBe(503);
  });
});

it.each([
  ['verified', 'staff', true, false, true], ['other', 'staff', true, false, false],
  ['verified', 'student', true, false, false], ['verified', 'staff', false, false, false],
  ['verified', 'staff', true, true, false],
] as const)('checks preview actor, role, and account state (%s, %s, %s, %s)', async (actor, role, is_active, suspended, allowed) => {
  vi.stubEnv('PORTAL_PREVIEW_SIGNING_SECRET', 'isolated-preview-signing-test');
  try {
    mocks.from.mockImplementation((table: string) => ({
      select: () => ({ eq: () => table === 'profiles'
        ? { maybeSingle: async () => ({ data: { role, is_active, suspended }, error: null }) }
        : Promise.resolve({ data: [], error: null }) }),
    }));
    const req = request();
    req.cookies.set(COURSE_PREVIEW_COOKIE, createPortalPreviewHandoff(actor, 'preview-course'));
    const result = await (await GET(req)).json();
    expect(result.previewCourseId).toBe(allowed ? 'preview-course' : undefined);
  } finally {
    vi.unstubAllEnvs();
  }
});
