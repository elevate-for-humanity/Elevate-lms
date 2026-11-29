// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({
  user: null as any, userError: null as any, otp: vi.fn(), getUser: vi.fn(), admin: vi.fn(),
  limiter: vi.fn(), rate: vi.fn(), trial: vi.fn(), appTrial: vi.fn(), subscription: vi.fn(), welcome: vi.fn(),
  generateLink: vi.fn(), tables: {} as Record<string, any[]>, writes: [] as any[],
  beforeWebsiteUpdate: null as (() => void) | null,
  websiteReadback: null as ((row: any) => any) | null,
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: {
  getUser: mocks.getUser, signInWithOtp: mocks.otp,
} }) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.admin }));
vi.mock('@/lib/rate-limit', () => ({ strictRateLimit: { get: () => ({ limit: mocks.limiter }) } }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: mocks.rate }));
vi.mock('@/lib/workspace/start-workspace-trial', () => ({ startWorkspaceTrial: mocks.trial }));
vi.mock('@/lib/trial/start-app-trial', () => ({ startAppTrial: mocks.appTrial }));
vi.mock('@/lib/apps/sync-subscription', () => ({ appSubscriptionUpgradeUrl: (slug: string, reason: string) => `/store/apps/${slug}?reason=${reason}`, syncIndividualAppSubscription: mocks.subscription, hasIndividualAppAccess: (value: any) => value?.status === 'trial' }));
vi.mock('@/lib/resend', () => ({ resend: { emails: { send: mocks.welcome } } }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_path: string, fn: any) => fn }));
vi.mock('@/lib/api/withRuntime', () => ({ withRuntime: (...args: any[]) => args.at(-1) }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
import { requireTrialOwnerMailbox, verifiedTrialOwner } from '@/lib/workspace/trial-owner-email';
import { getWebsiteBuilderAccess } from '@/lib/apps/website-builder-access';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';
import { ensureTrialOwnerAccess } from '@/lib/workspace/ensure-trial-owner-access';
import { POST as managed } from '@/apps/marketing/app/api/trial/start-managed/route';
import { POST as demo } from '@/apps/marketing/app/api/store/demo/convert/route';
import { POST as launch } from '@/apps/lms/app/api/onboarding/launch/route';
const email = 'owner@example.com';
const input = { workspaceId: 'workspace', tenantId: 'tenant', organizationId: 'org', ownerEmail: email, ownerName: 'Owner Name', reference: 'test', source: 'managed_trial' as const };
function database() {
  return { auth: { admin: { generateLink: mocks.generateLink } }, from(table: string) {
    const filters: Array<(row: any) => boolean> = []; let action = 'read', patch: any, one = false;
    const q: any = {
      select: () => q, eq: (key: string, value: any) => { filters.push(row => row[key] === value); return q; },
      is: (key: string, value: any) => { filters.push(row => row[key] == null && value === null); return q; },
      order: () => q, limit: () => q, maybeSingle: () => { one = true; return q; },
      insert: (value: any) => { action = 'insert'; patch = value; return q; },
      upsert: (value: any) => { action = 'upsert'; patch = value; return q; },
      update: (value: any) => { action = 'update'; patch = value; return q; },
      then(resolve: any) {
        if (table === 'user_websites' && action === 'update') mocks.beforeWebsiteUpdate?.();
        const rows = (mocks.tables[table] || []).filter(row => filters.every(filter => filter(row)));
        if (action !== 'read') {
          mocks.writes.push({ table, action, patch });
          if (action === 'update') rows.forEach(row => Object.assign(row, patch));
          else (mocks.tables[table] ||= []).push(patch);
        }
        const result = one ? rows[0] ?? null : rows;
        return Promise.resolve({ data: table === 'user_websites' && action === 'update' && mocks.websiteReadback ? mocks.websiteReadback(result) : result && action === 'read' ? structuredClone(result) : result, error: null }).then(resolve);
      },
    }; return q;
  } };
}
function request(path = '/api/trial/start-managed', body: any = {}) {
  return new NextRequest(`https://www.elevateforhumanity.org${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.user = null; mocks.userError = null; mocks.writes = []; mocks.beforeWebsiteUpdate = null; mocks.websiteReadback = null;
  mocks.getUser.mockImplementation(async () => ({ data: { user: mocks.user }, error: mocks.userError }));
  mocks.otp.mockResolvedValue({ data: { user: null, session: null, action_link: 'must-never-escape', token: 'must-never-escape' }, error: null });
  mocks.rate.mockResolvedValue(null); mocks.limiter.mockResolvedValue({ success: true });
  mocks.appTrial.mockResolvedValue({ status: 'started' }); mocks.subscription.mockResolvedValue({ status: 'trial' });
  mocks.welcome.mockResolvedValue({});
  mocks.tables = {
    customer_workspaces: [{ id: 'workspace', owner_email: email, organization_id: 'org', tenant_id: 'tenant', metadata: {} }],
    user_websites: [{ id: 'website', user_id: null, organization_id: 'org', is_published: true, status: 'published', site_config: { meta: {} }, updated_at: '2026-11-29T00:00:00Z' }],
    organization_users: [], tenant_memberships: [], profiles: [],
    demo_sales_sessions: [{ id: 'demo', session_token: 'demo-token', product_key: 'website-builder', state: {} }],
  };
  mocks.admin.mockResolvedValue(database());
  mocks.trial.mockResolvedValue({ ok: true, workspaceId: 'workspace', tenantId: 'tenant', organizationId: 'org', slug: 'workspace', builderUrl: '/apps/website-builder', publicPreviewUrl: null, dashboardUrl: '/apps/website-builder', trialEndsAt: '2026-12-15T00:00:00Z' });
});
function confirmedOwner() { mocks.user = { id: 'verified-owner', email, email_confirmed_at: '2026-11-01T00:00:00Z', is_anonymous: false }; }

describe('trial mailbox verification delivery', () => {
  it.each(['existing', 'new'])('sends %s mailbox proof through native Auth without returning any credential', async () => {
    const response = await requireTrialOwnerMailbox(request(), email);
    expect(response?.status).toBe(202); expect(await response!.json()).toEqual({ ok: true, requiresEmailVerification: true, onboardingComplete: false, returnUrl: '/store/trial?resume=1', message: expect.any(String) });
    expect(mocks.otp).toHaveBeenCalledWith({ email, options: { shouldCreateUser: true, emailRedirectTo: 'https://www.elevateforhumanity.org/auth/callback?next=%2Fstore%2Ftrial%3Fresume%3D1' } });
    expect(mocks.generateLink).not.toHaveBeenCalled(); expect(mocks.admin).not.toHaveBeenCalled(); expect(mocks.writes).toEqual([]);
  });
  it('accepts only a confirmed server-authenticated matching mailbox', async () => {
    for (const user of [null, { id: 'victim', email }, { id: 'other', email: 'attacker@example.com', email_confirmed_at: 'now' }, { id: 'anonymous', email, email_confirmed_at: 'now', is_anonymous: true }]) {
      mocks.user = user; expect(await verifiedTrialOwner(email)).toBeNull();
    }
    confirmedOwner(); expect((await verifiedTrialOwner(email))?.id).toBe('verified-owner');
    expect(await requireTrialOwnerMailbox(request(), email)).toBeNull(); expect(mocks.otp).not.toHaveBeenCalled();
  });
  it('enforces send limits without delivering a new Auth message', async () => {
    mocks.limiter.mockResolvedValue({ success: false });
    expect((await requireTrialOwnerMailbox(request(), email))?.status).toBe(429); expect(mocks.otp).not.toHaveBeenCalled();
  });
  it('reports native delivery failure without leaking provider response details', async () => {
    mocks.otp.mockResolvedValue({ error: { status: 500, message: 'private-provider-detail' } });
    const response = await requireTrialOwnerMailbox(request(), email);
    expect(response?.status).toBe(503); expect(await response!.text()).not.toContain('private-provider-detail');
  });
});

describe('trial owner provisioning authorization', () => {
  it('rejects unverified and mismatched actors before privileged reads or writes', async () => {
    expect(await ensureTrialOwnerAccess({ ...input, userId: 'victim', emailConfirmed: true } as any)).toMatchObject({ ok: false, stage: 'identity_ready' });
    expect(mocks.admin).not.toHaveBeenCalled(); expect(mocks.generateLink).not.toHaveBeenCalled(); expect(mocks.writes).toEqual([]);
  });
  it.each(['mailbox', 'organization', 'tenant'])('rejects stored workspace %s mismatches without changing access', async mismatch => {
    confirmedOwner(); const workspace = mocks.tables.customer_workspaces[0];
    if (mismatch === 'mailbox') workspace.owner_email = 'victim@example.com';
    if (mismatch === 'organization') workspace.organization_id = 'victim-org';
    if (mismatch === 'tenant') workspace.tenant_id = 'victim-tenant';
    expect(await ensureTrialOwnerAccess(input)).toMatchObject({ ok: false, stage: 'identity_ready' }); expect(mocks.writes).toEqual([]);
  });
  it.each(['https://attacker.example/login', '/apps/website-builder/edit/other-workspace'])('rejects an unrelated builder destination %s', async builderUrl => {
    confirmedOwner(); expect(await ensureTrialOwnerAccess({ ...input, builderUrl })).toMatchObject({ ok: false }); expect(mocks.writes).toEqual([]);
  });
  it.each(['sam-gov', 'grants'] as const)('opens the intended %s app without granting a different product', async appSlug => {
    confirmedOwner(); const result = await ensureTrialOwnerAccess({ ...input, appSlug });
    expect(result).toMatchObject({ ok: true, builderUrl: `https://www.elevateforhumanity.org/apps/${appSlug}` });
    expect(mocks.appTrial).toHaveBeenCalledWith('verified-owner', appSlug, expect.anything());
    expect(mocks.appTrial).not.toHaveBeenCalledWith('verified-owner', 'website-builder', expect.anything());
  });
  it('does not reactivate revoked membership or promote a lower-role member', async () => {
    confirmedOwner(); mocks.tables.organization_users.push({ organization_id: 'org', user_id: 'verified-owner', status: 'revoked', role: 'org_owner' });
    expect(await ensureTrialOwnerAccess(input)).toMatchObject({ ok: false, stage: 'organization_access_ready' }); expect(mocks.writes).toEqual([]);
  });
  it('never takes an existing website from another owner', async () => {
    confirmedOwner(); mocks.tables.user_websites[0].user_id = 'other-owner';
    expect(await ensureTrialOwnerAccess(input)).toMatchObject({ ok: false, stage: 'builder_ready' }); expect(mocks.writes).toEqual([]);
  });
  it('completes a verified new signup without generating auth links or unpublishing an existing website', async () => {
    confirmedOwner(); mocks.tables.profiles.push({ id: 'verified-owner', role: 'student', email, full_name: 'Existing Student' });
    const result = await ensureTrialOwnerAccess(input);
    expect(result).toEqual({ ok: true, userId: 'verified-owner', builderUrl: '/apps/website-builder', requiresEmailVerification: false });
    expect(mocks.tables.organization_users).toContainEqual({ organization_id: 'org', user_id: 'verified-owner', role: 'org_owner', status: 'active' });
    expect(mocks.tables.tenant_memberships).toContainEqual({ tenant_id: 'tenant', user_id: 'verified-owner', role: 'owner' });
    expect(mocks.tables.user_websites[0]).toMatchObject({ user_id: 'verified-owner', is_published: true, status: 'published' });
    expect(mocks.tables.profiles[0].role).toBe('student');
    expect(await canManageHostedWebsite(database() as any, 'website', 'verified-owner')).toBe(true);
    expect(await getWebsiteBuilderAccess('verified-owner', database() as any)).toMatchObject({ allowed: true, isAdmin: false });
    expect(mocks.generateLink).not.toHaveBeenCalled();
  });
  it.each(['draft', 'owner', 'organization'])(
    'preserves a concurrent website %s change and requires retry rather than claiming onboarding success', async (change) => {
      confirmedOwner();
      mocks.beforeWebsiteUpdate = () => {
        const website = mocks.tables.user_websites[0];
        if (change === 'draft') {
          website.site_config = { homepage: { heroTitle: 'Newest editor content' }, meta: {} };
          website.updated_at = '2026-11-29T00:01:00Z';
        }
        if (change === 'owner') website.user_id = 'concurrent-owner';
        if (change === 'organization') website.organization_id = 'concurrent-org';
      };
      const result = await ensureTrialOwnerAccess(input);
      expect(result).toMatchObject({ ok: false, stage: 'builder_ready', error: expect.stringMatching(/Refresh and retry/) });
      const website = mocks.tables.user_websites[0];
      if (change === 'draft') expect(website.site_config.homepage.heroTitle).toBe('Newest editor content');
      if (change === 'owner') expect(website.user_id).toBe('concurrent-owner');
      if (change === 'organization') expect(website.organization_id).toBe('concurrent-org');
      expect(website.site_config.meta).not.toHaveProperty('onboardingSource');
    },
  );
  it.each([null, 'verified-owner'])('supports legacy null write tokens with existing owner %s', async (owner) => {
    confirmedOwner(); mocks.tables.user_websites[0].updated_at = null; mocks.tables.user_websites[0].user_id = owner;
    expect(await ensureTrialOwnerAccess(input)).toMatchObject({ ok: true });
    expect(mocks.tables.user_websites[0].user_id).toBe('verified-owner');
  });
  it.each([null, 'different-owner'])('does not report success with a missing or contradictory write receipt: %s', async (owner) => {
    confirmedOwner(); mocks.websiteReadback = (row) => owner === null ? null : ({ ...row, user_id: owner });
    expect(await ensureTrialOwnerAccess(input)).toMatchObject({ ok: false, stage: 'builder_ready' });
  });
  it('accepts the database-owned updated_at token rather than requiring the application clock', async () => {
    confirmedOwner(); mocks.websiteReadback = (row) => ({ ...row, updated_at: '2026-11-29T16:15:00.123456+00:00' });
    expect(await ensureTrialOwnerAccess(input)).toMatchObject({ ok: true });
  });
});

const routes = [
  ['managed trial', managed, { orgName: 'Example Business', adminName: 'Owner Name', adminEmail: email }],
  ['demo conversion', demo, { demoToken: 'demo-token', organizationName: 'Example Business', ownerName: 'Owner Name', ownerEmail: email }],
  ['business launch', launch, { organizationName: 'Example Business', ownerName: 'Owner Name', ownerEmail: email }],
] as const;
describe.each(routes)('%s public response boundary', (_name, handler, body) => {
  it('cannot mint a victim login or mutate their workspace from supplied identity fields', async () => {
    const response = await handler(request('/api/trial/test', { ...body, actor: { id: 'victim', email_confirmed_at: 'now' }, userId: 'victim', verified: true }));
    expect(response.status).toBe(202); const result = await response.json();
    expect(result).toMatchObject({ requiresEmailVerification: true, onboardingComplete: false });
    expect(JSON.stringify(result)).not.toMatch(/action_link|loginUrl|access_token|refresh_token|must-never-escape/);
    expect(mocks.trial).not.toHaveBeenCalled(); expect(mocks.writes).toEqual([]); expect(mocks.generateLink).not.toHaveBeenCalled();
  });
  it('completes setup after real server email verification and returns only public workspace destinations', async () => {
    confirmedOwner(); const response = await handler(request('/api/trial/test', body));
    expect(response.status).toBe(200); const result = await response.json();
    expect(result).toMatchObject({ ok: true, requiresEmailVerification: false, dashboardUrl: '/apps/website-builder' });
    expect(JSON.stringify(result)).not.toMatch(/action_link|loginUrl|access_token|refresh_token/); expect(mocks.otp).not.toHaveBeenCalled(); expect(mocks.generateLink).not.toHaveBeenCalled();
  });
});
