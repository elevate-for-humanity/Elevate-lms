// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ verify: vi.fn(), exchange: vi.fn(), cookies: undefined as any }));
vi.mock('@/lib/supabase/public-config', () => ({ getServerPublicSupabaseConfig: () => ({ url: 'https://fixture.supabase.co', anonKey: 'fixture-public-key' }) }));
vi.mock('@/lib/utils/site-urls', () => ({ siteUrls: { app: 'https://app.elevateforhumanity.org' } }));
vi.mock('@supabase/ssr', () => ({ createServerClient: (_url: string, _key: string, options: any) => {
  mocks.cookies = options.cookies;
  return { auth: { verifyOtp: mocks.verify, exchangeCodeForSession: mocks.exchange } };
} }));
import { GET, POST } from '@/apps/lms/app/api/auth/recovery-callback/route';
import { generateEnrollmentPasswordSetupLink } from '@/lib/enrollment/account-links';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.verify.mockImplementation(async () => {
    mocks.cookies.setAll([{ name: 'sb-fixture-auth-token', value: 'fixture-session', options: { path: '/', secure: true, sameSite: 'lax' } }]);
    return { data: { session: { user: { id: 'fixture-user' } } }, error: null };
  });
  mocks.exchange.mockResolvedValue({ data: { session: { user: { id: 'fixture-user' } } }, error: null });
});
function submit(next = '/reset-password?portal=employer&mode=recovery', origin = 'https://app.elevateforhumanity.org') {
  return new NextRequest('https://app.elevateforhumanity.org/api/auth/recovery-callback', {
    method: 'POST', headers: { origin }, body: new URLSearchParams({ token_hash: 'fixture-one-time-token', next }),
  });
}
it('completes the enrollment-generated setup URL through the scanner-safe session handoff', async () => {
  const db = { auth: { admin: { generateLink: vi.fn().mockResolvedValue({
    data: { properties: { hashed_token: 'fixture-enrollment-token' } }, error: null,
  }) } } };
  const setupUrl = new URL(await generateEnrollmentPasswordSetupLink(db as any, 'learner@example.test'));
  const preview = await GET(new NextRequest(setupUrl));
  expect(preview.status).toBe(200);
  expect(mocks.verify).not.toHaveBeenCalled();
  const response = await POST(new NextRequest(setupUrl.origin + setupUrl.pathname, {
    method: 'POST', headers: { origin: setupUrl.origin },
    body: new URLSearchParams({ token_hash: setupUrl.searchParams.get('token_hash')!, next: setupUrl.searchParams.get('next')! }),
  }));
  expect(mocks.verify).toHaveBeenCalledWith({ type: 'recovery', token_hash: 'fixture-enrollment-token' });
  expect(response.headers.get('location')).toBe('https://app.elevateforhumanity.org/reset-password?mode=recovery');
  expect(response.headers.get('set-cookie')).toContain('fixture-session');
});
it('does not consume recovery tokens during email previews', async () => {
  const response = await GET(new NextRequest('https://app.elevateforhumanity.org/api/auth/recovery-callback?token_hash=fixture-one-time-token'));
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('Continue to Password Setup');
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(response.headers.get('referrer-policy')).toBe('same-origin');
});
it('persists the verified recovery session on the password-form redirect', async () => {
  const response = await POST(submit());
  expect(mocks.verify).toHaveBeenCalledWith({ type: 'recovery', token_hash: 'fixture-one-time-token' });
  const destination = new URL(response.headers.get('location')!);
  expect(destination.pathname).toBe('/reset-password');
  expect(destination.searchParams.get('mode')).toBe('recovery');
  expect(destination.searchParams.get('portal')).toBe('employer');
  expect(response.headers.get('set-cookie')).toContain('fixture-session');
  expect(response.headers.get('set-cookie')).toContain('Domain=.elevateforhumanity.org');
  expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
});
it('persists recovery cookies when exchanging a PKCE code', async () => {
  mocks.exchange.mockImplementation(async () => {
    mocks.cookies.setAll([{ name: 'sb-fixture-auth-token', value: 'fixture-code-session', options: { path: '/', secure: true, sameSite: 'lax' } }]);
    return { data: { session: { user: { id: 'fixture-user' } } }, error: null };
  });
  const response = await POST(new NextRequest('https://app.elevateforhumanity.org/api/auth/recovery-callback', {
    method: 'POST',
    headers: { origin: 'https://app.elevateforhumanity.org' },
    body: new URLSearchParams({ code: 'fixture-pkce-code' }),
  }));
  expect(mocks.exchange).toHaveBeenCalledWith('fixture-pkce-code');
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(response.headers.get('location')).toBe('https://app.elevateforhumanity.org/reset-password?mode=recovery');
  expect(response.headers.get('set-cookie')).toContain('fixture-code-session');
  expect(response.headers.get('set-cookie')).toContain('Domain=.elevateforhumanity.org');
});
it.each(['https://admin.elevateforhumanity.org/dashboard', '/login', '//evil.example'])('keeps recovery on the password form even for next=%s', async (next) => {
  const response = await POST(submit(next));
  expect(response.headers.get('location')).toBe('https://app.elevateforhumanity.org/reset-password?mode=recovery');
});
it('shows expired recovery on the reset page instead of an unrelated login screen', async () => {
  mocks.verify.mockResolvedValue({ data: { session: null }, error: new Error('expired') });
  const response = await POST(submit());
  expect(response.headers.get('location')).toContain('/reset-password?mode=recovery');
  expect(response.headers.get('location')).toContain('error=recovery_failed');
  expect(response.headers.get('set-cookie')).toBeNull();
});
it('rejects cross-origin recovery submissions without verifying a token', async () => {
  const response = await POST(submit(undefined, 'https://evil.example'));
  expect(response.status).toBe(403);
  expect(mocks.verify).not.toHaveBeenCalled();
});
it('reports missing tokens without using any existing signed-in session', async () => {
  const response = await GET(new NextRequest('https://app.elevateforhumanity.org/api/auth/recovery-callback'));
  expect(response.headers.get('location')).toContain('error=missing_recovery_token');
  expect(mocks.verify).not.toHaveBeenCalled();
});

it.each(['null', ''])('rejects opaque or missing origins (%s) without consuming recovery tokens', async (origin) => {
  const response = await POST(submit(undefined, origin));
  expect(response.status).toBe(403);
  expect(mocks.verify).not.toHaveBeenCalled();
});

it('preserves the approved LMS alias while rejecting cross-alias POSTs', async () => {
  const url = 'https://lms.elevateforhumanity.org/api/auth/recovery-callback';
  const body = new URLSearchParams({ token_hash: 'expired', next: '/reset-password?portal=host-shop' });
  mocks.verify.mockResolvedValue({ data: { session: null }, error: new Error('expired') });
  const response = await POST(new NextRequest(url, { method: 'POST', headers: { origin: 'https://lms.elevateforhumanity.org' }, body }));
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('https://lms.elevateforhumanity.org/reset-password?mode=recovery&portal=host-shop&error=recovery_failed');
  mocks.verify.mockClear();
  const rejected = await POST(new NextRequest(url, { method: 'POST', headers: { origin: 'https://app.elevateforhumanity.org' }, body }));
  expect(rejected.status).toBe(403);
  expect(mocks.verify).not.toHaveBeenCalled();
});


it('accepts the approved public Host behind an internal Cloud Run request URL', async () => {
  mocks.verify.mockResolvedValue({ data: { session: null }, error: new Error('expired') });
  const response = await POST(new NextRequest('http://localhost:8080/api/auth/recovery-callback', {
    method: 'POST', headers: { host: 'app.elevateforhumanity.org', origin: 'https://app.elevateforhumanity.org' },
    body: new URLSearchParams({ token_hash: 'expired' }),
  }));
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('https://app.elevateforhumanity.org/reset-password?mode=recovery&error=recovery_failed');
});

it.each(['evil.example', 'app.elevateforhumanity.org.evil.example', 'app.elevateforhumanity.org:444'])('rejects an unapproved ingress host %s', async host => {
  const response = await POST(new NextRequest('http://localhost:8080/api/auth/recovery-callback', {
    method: 'POST', headers: { host, origin: 'https://app.elevateforhumanity.org', 'x-forwarded-host': 'app.elevateforhumanity.org' },
    body: new URLSearchParams({ token_hash: 'must-not-consume' }),
  }));
  expect(response.status).toBe(403);
  expect(mocks.verify).not.toHaveBeenCalled();
});
