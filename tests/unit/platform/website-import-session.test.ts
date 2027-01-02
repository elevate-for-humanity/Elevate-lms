// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const state = vi.hoisted(() => ({
  status: 'authenticated',
  userId: '11111111-1111-4111-8111-111111111111' as string | null,
  plan: 'enterprise',
  allowed: true,
  isAdmin: true,
  subscriptionStatus: 'active',
  organizationUser: null as string | null,
  creditsAllowed: true,
  rateLimited: false,
  client: {},
  access: vi.fn(),
  crawl: vi.fn(),
  data: vi.fn(),
  credit: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => state.client }));
vi.mock('@/lib/auth/resolve-session', () => ({
  getVerifiedUser: async () => ({
    status: state.status,
    user: state.userId ? { id: state.userId } : null,
  }),
}));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_path: string, handler: unknown) => handler }));
vi.mock('@/lib/api/withRateLimit', () => ({
  applyRateLimit: async () => state.rateLimited ? NextResponse.json({}, { status: 429 }) : null,
}));
vi.mock('@/lib/apps/website-builder-access', () => ({
  getWebsiteBuilderAccess: async (userId: string, client: unknown) => {
    state.access(userId, client);
    return { allowed: state.allowed, isAdmin: state.isAdmin, plan: state.plan, status: state.subscriptionStatus };
  },
}));
vi.mock('@/lib/platform/require-feature-for-auth', () => ({
  requireFeatureForAuth: async () => state.organizationUser
    ? { userId: state.organizationUser, tenantId: 'fixture-tenant' }
    : NextResponse.json({}, { status: 403 }),
}));
vi.mock('@/lib/apps/website-builder-trial', () => ({
  consumeWebsiteBuilderCredits: async (...args: unknown[]) => {
    state.credit(...args);
    return { allowed: state.creditsAllowed, balance: 0 };
  },
}));
vi.mock('@/lib/websites/import-site-service', () => ({
  importExistingWebsite: async (url: string) => {
    state.crawl(url);
    return { originalUrl: url, config: { navigation: [], meta: {} } };
  },
}));
vi.mock('@/lib/websites/merge-imports', () => ({ mergeWebsiteImports: (imports: unknown[]) => imports[0] }));
vi.mock('@/lib/websites/import-data-service', () => ({
  importStructuredWebsiteData: (input: unknown) => {
    state.data(input);
    return { siteName: 'Fixture', recordCount: 1, format: 'json', config: { pages: [], template: { colors: {} } } };
  },
}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));

import { POST as importUrl } from '@/apps/marketing/app/api/apps/website-builder/import/route';
import { POST as importData } from '@/apps/marketing/app/api/apps/website-builder/import-data/route';

const owner = '11111111-1111-4111-8111-111111111111';
const url = 'https://example.org';
const request = (body: unknown, headers: Record<string, string> = {}) => new NextRequest(
  'https://www.elevateforhumanity.org/api/apps/website-builder/import',
  { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) },
);
const runUrl = (headers?: Record<string, string>) => importUrl(request({ urls: [url] }, headers));
const runData = (headers?: Record<string, string>) => importData(request({ fileName: 'test.json', content: '{}' }, headers));

beforeEach(() => {
  state.status = 'authenticated';
  state.userId = owner;
  state.allowed = true;
  state.isAdmin = true;
  state.plan = 'enterprise';
  state.subscriptionStatus = 'active';
  state.organizationUser = null;
  state.creditsAllowed = true;
  state.rateLimited = false;
  vi.clearAllMocks();
});

describe('Website import uses the canonical verified browser session', () => {
  it('permits a verified entitled owner for both import modes using the same client', async () => {
    expect((await runUrl()).status).toBe(200);
    expect((await runData()).status).toBe(200);
    expect(state.access.mock.calls).toEqual([[owner, state.client], [owner, state.client]]);
    expect(state.crawl).toHaveBeenCalledOnce();
    expect(state.data).toHaveBeenCalledOnce();
    expect(state.credit).not.toHaveBeenCalled();
  });
  it.each(['anonymous', 'session_expired'])('denies %s before entitlement or import', async (status) => {
    state.status = status;
    state.userId = null;
    expect((await runUrl()).status).toBe(401);
    expect((await runData()).status).toBe(401);
    expect(state.access).not.toHaveBeenCalled();
    expect(state.crawl).not.toHaveBeenCalled();
    expect(state.data).not.toHaveBeenCalled();
  });
  it('rejects service-role-only requests', async () => {
    state.status = 'anonymous';
    state.userId = null;
    const headers = { 'x-internal-service-key': 'fixture' };
    expect((await runUrl(headers)).status).toBe(401);
    expect((await runData(headers)).status).toBe(401);
    expect(state.access).not.toHaveBeenCalled();
  });
  it('returns retryable 503 on temporary auth verification failure', async () => {
    state.status = 'verification_unavailable';
    state.userId = null;
    for (const response of [await runUrl(), await runData()]) {
      expect(response.status).toBe(503);
      expect(response.headers.get('Retry-After')).toBe('30');
    }
    expect(state.access).not.toHaveBeenCalled();
  });
  it('preserves entitlement denial and never starts an unauthorized import', async () => {
    state.allowed = false;
    state.isAdmin = false;
    expect((await runUrl()).status).toBe(403);
    expect((await runData()).status).toBe(403);
    expect(state.crawl).not.toHaveBeenCalled();
    expect(state.data).not.toHaveBeenCalled();
  });
  it('honors an organization entitlement only for the verified same user', async () => {
    state.allowed = false;
    state.isAdmin = false;
    state.organizationUser = 'another-user';
    expect((await runUrl()).status).toBe(403);
    expect(state.crawl).not.toHaveBeenCalled();
    state.organizationUser = owner;
    expect((await runUrl()).status).toBe(200);
  });
  it('keeps URL trial credit metering', async () => {
    state.isAdmin = false;
    state.plan = 'starter';
    state.subscriptionStatus = 'trial';
    state.creditsAllowed = false;
    expect((await runUrl()).status).toBe(402);
    expect(state.credit).toHaveBeenCalledWith(state.client, owner, 'initial_site_generation');
    expect(state.crawl).not.toHaveBeenCalled();
  });
  it('keeps the rate limit before auth or the crawl', async () => {
    state.rateLimited = true;
    expect((await runUrl()).status).toBe(429);
    expect((await runData()).status).toBe(429);
    expect(state.access).not.toHaveBeenCalled();
  });
});
