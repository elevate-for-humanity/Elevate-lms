// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@/lib/supabase';

const mocks = vi.hoisted(() => ({ send: vi.fn(), warn: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: mocks.warn, error: vi.fn() } }));
vi.mock('@/lib/email/sendgrid', () => ({ sendEmail: mocks.send }));
vi.mock('@/lib/utils/site-urls', () => ({ siteUrls: {
  app: 'https://app.elevateforhumanity.org', site: 'https://www.elevateforhumanity.org',
  login: 'https://app.elevateforhumanity.org/login', dashboard: 'https://app.elevateforhumanity.org/lms/dashboard',
} }));

import { enrollmentDashboardUrl, generateEnrollmentPasswordSetupLink } from '@/lib/enrollment/account-links';
import { provisionAccount } from '@/lib/enrollment/provision-account';

function fixture(existing = false, existingId = 'existing-learner', tenant: string | null = 'program-tenant') {
  const generateLink = vi.fn().mockResolvedValue({
    data: { properties: { hashed_token: 'fixture-one-time-token', action_link: 'https://auth.example/verify#unsafe-fragment' } },
    error: null,
  });
  const createUser = vi.fn().mockResolvedValue({ data: { user: { id: 'new-learner' } }, error: null });
  const insert = vi.fn().mockResolvedValue({ error: null });
  const db = {
    auth: { admin: { generateLink, createUser } },
    from: vi.fn((table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({
        data: table === 'programs' ? { tenant_id: tenant } : existing ? { id: existingId } : null,
      }) }) }),
      insert,
    })),
  };
  return { db: db as unknown as SupabaseClient, generateLink, createUser, insert };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.send.mockResolvedValue({ success: true });
});

describe('enrollment password setup', () => {
  it('uses a first-party hashed-token handoff without a Supabase fragment redirect', async () => {
    const { db, generateLink } = fixture();
    const url = new URL(await generateEnrollmentPasswordSetupLink(db, ' Learner@Example.test '));
    expect(generateLink).toHaveBeenCalledWith({ type: 'recovery', email: 'learner@example.test' });
    expect(url.origin).toBe('https://app.elevateforhumanity.org');
    expect(url.pathname).toBe('/api/auth/recovery-callback');
    expect(url.searchParams.get('token_hash')).toBe('fixture-one-time-token');
    expect(url.searchParams.get('type')).toBe('recovery');
    expect(url.searchParams.get('next')).toBe('/reset-password?mode=recovery');
    expect(url.hash).toBe('');
  });

  it.each(['error', 'missing-hash', 'throw'])('provides a usable reset request page when generation fails: %s', async failure => {
    const { db, generateLink } = fixture();
    if (failure === 'throw') generateLink.mockRejectedValue(new Error('fixture provider unavailable'));
    else generateLink.mockResolvedValue({ data: { properties: { action_link: 'https://auth.example/broken' } }, error: failure === 'error' ? { message: 'unavailable' } : null });
    expect(await generateEnrollmentPasswordSetupLink(db, 'learner@example.test')).toBe('https://app.elevateforhumanity.org/reset-password');
  });

  it('returns a safe setup link for a pending applicant without announcing full enrollment', async () => {
    const { db, insert } = fixture();
    const result = await provisionAccount({
      db, email: 'learner@example.test', fullName: 'Test Learner',
      programName: 'Bookkeeping', programSlug: 'bookkeeping',
      enrollmentStatus: 'pending', sendWelcomeEmail: false, postLoginUrl: '/onboarding/learner',
    });
    expect(result.userId).toBe('new-learner');
    expect(result.emailSent).toBe(false);
    expect(result.passwordSetupLink).toContain('/api/auth/recovery-callback?');
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ enrollment_status: 'pending', tenant_id: 'program-tenant' }));
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('stops before creating an orphan Auth user if program ownership is missing', async () => {
    const { db, createUser } = fixture(false, undefined, null);
    const result = await provisionAccount({ db, email: 'learner@example.test', fullName: 'Test Learner', programName: 'Bookkeeping', programSlug: 'bookkeeping' });
    expect(result.error).toBe('Program ownership unavailable');
    expect(createUser).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('sends a permanent dashboard and login alongside the new-account setup link', async () => {
    const { db } = fixture();
    await provisionAccount({ db, email: 'learner@example.test', fullName: 'Test Learner', programName: 'Bookkeeping', programSlug: 'bookkeeping' });
    const message = mocks.send.mock.calls[0][0];
    expect(message.html).toContain('https://app.elevateforhumanity.org/lms/dashboard');
    expect(message.html).toContain('https://app.elevateforhumanity.org/login');
    expect(message.html).toContain('<strong>Email:</strong> learner@example.test');
    expect(message.html).toContain('/api/auth/recovery-callback?');
    expect(message.html).not.toContain('/auth/callback?redirect=');
    expect(message.html).not.toContain('unsafe-fragment');
  });

  it('preserves an existing account and password when sending enrollment access instructions', async () => {
    const { db, generateLink, createUser } = fixture(true);
    const result = await provisionAccount({ db, email: 'learner@example.test', fullName: 'Test Learner', programName: 'Bookkeeping', programSlug: 'bookkeeping' });
    expect(result).toEqual({ userId: 'existing-learner', isNewUser: false, passwordSetupLink: null, emailSent: true });
    expect(generateLink).not.toHaveBeenCalled();
    expect(createUser).not.toHaveBeenCalled();
    expect(mocks.send.mock.calls[0][0].html).toContain('https://app.elevateforhumanity.org/lms/dashboard');
  });
  it('offers permanent password setup when a rejected first welcome is retried for the newly created account', async () => {
    mocks.send.mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true });
    const initial = fixture();
    const input = { email: 'learner@example.test', fullName: 'Test Learner', programName: 'Bookkeeping', programSlug: 'bookkeeping' };
    const created = await provisionAccount({ ...input, db: initial.db });
    expect(created.emailSent).toBe(false);
    const retry = fixture(true, created.userId!);
    const resent = await provisionAccount({ ...input, db: retry.db });
    expect(resent).toMatchObject({ userId: created.userId, isNewUser: false, emailSent: true });
    expect(retry.createUser).not.toHaveBeenCalled();
    expect(retry.generateLink).not.toHaveBeenCalled();
    expect(mocks.send.mock.calls[1][0].html).toContain('https://app.elevateforhumanity.org/reset-password');
    expect(mocks.send.mock.calls[1][0].html).toContain('Set or reset your password');
  });

  it.each([
    [false, 'rejected'], [false, 'throws'], [true, 'rejected'], [true, 'throws'],
  ])('preserves account success but reports undelivered welcome: existing=%s, failure=%s', async (existing, failure) => {
    const { db } = fixture(Boolean(existing));
    if (failure === 'throws') mocks.send.mockRejectedValue(new Error('fixture provider unavailable'));
    else mocks.send.mockResolvedValue({ success: false });
    const result = await provisionAccount({ db, email: 'learner@example.test', fullName: 'Test Learner', programName: 'Bookkeeping', programSlug: 'bookkeeping' });
    expect(result.userId).toBe(existing ? 'existing-learner' : 'new-learner');
    expect(result.emailSent).toBe(false);
    expect(result.error).toBeUndefined();
  });
});

describe('permanent enrollment destinations', () => {
  it.each(['/onboarding/learner', 'https://www.elevateforhumanity.org/apprentice'])('keeps supported legacy portal destinations on LMS: %s', destination => {
    expect(enrollmentDashboardUrl(destination)).toBe(`https://app.elevateforhumanity.org${new URL(destination, 'https://app.elevateforhumanity.org').pathname}`);
  });
  it.each(['//evil.example', 'https://evil.example/apprentice', '/auth/callback?token=secret', '/login?redirect=//evil.example'])('does not create credential callbacks or off-site links: %s', destination => {
    expect(enrollmentDashboardUrl(destination)).toBe('https://app.elevateforhumanity.org/lms/dashboard');
  });
});
