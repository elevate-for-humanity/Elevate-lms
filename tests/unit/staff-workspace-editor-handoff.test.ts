import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  admin: vi.fn(), auth: vi.fn(), enqueue: vi.fn(), website: vi.fn(), emit: vi.fn(), subscription: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.admin, getAdminClient: mocks.admin }));
vi.mock('@/lib/admin/guards', () => ({ apiRequirePlatformStaff: mocks.auth }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }));
vi.mock('@/lib/platform/platform-owner', () => ({ fetchPlatformOwnerTenantId: vi.fn(async () => 'platform-tenant') }));
vi.mock('@/lib/apps/sync-subscription', () => ({ syncIndividualAppSubscription: mocks.subscription, appSubscriptionUpgradeUrl: () => '/upgrade' }));
vi.mock('@/lib/jobs/queue', () => ({ enqueueJob: mocks.enqueue }));
vi.mock('@/lib/tenant/provision-trial-website', () => ({ provisionTrialWebsite: mocks.website }));
vi.mock('@/lib/platform/orchestration/events', () => ({ emitPlatformEvent: mocks.emit, PlatformEventType: { PROVISIONING_COMPLETED: 'completed' } }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
import { provisionWorkspace } from '@/lib/workspace/provision-workspace';
import { POST } from '@/apps/admin/app/api/platform/workspaces/provision/route';
import { processWorkspaceProvision } from '@/lib/jobs/handlers/workspace-provision';
import { canManageHostedWebsite } from '@/lib/websites/can-manage-hosted-website';

const builderUrl = 'https://www.elevateforhumanity.org/apps/website-builder/edit/website';
const job = { id: 'job', tenant_id: 'tenant', payload: { workspace_id: 'workspace', organization_id: 'organization', slug: 'business', source_platform_event_id: 'paid-event' } } as any;
function memoryDb({ membershipReceiptMissing = false } = {}) {
  const rows: Record<string, any[]> = {
    profiles: [{ id: 'staff-actor', role: 'staff' }],
    tenants: [], organizations: [], customer_workspaces: [], organization_users: [], user_websites: [], website_collaborators: [], provisioning_events: [], app_access_grants: [], user_app_subscriptions: [],
  };
  const writes: Array<{ table: string; operation: string; values: any }> = [];
  const db: any = {
    from(table: string) {
      let operation = 'select', values: any;
      const filters: Array<[string, unknown]> = [];
      function result() {
        const matching = () => rows[table].filter((row) => filters.every(([key, value]) => row[key] === value));
        if (operation === 'insert') {
          writes.push({ table, operation, values });
          const saved = { id: table === 'tenants' ? 'tenant' : table === 'organizations' ? 'organization' : table === 'customer_workspaces' ? 'workspace' : `${table}-id`, ...values };
          rows[table].push(saved); operation = 'select';
          return { data: table === 'organization_users' && membershipReceiptMissing ? null : saved, error: null };
        }
        if (operation === 'update') {
          writes.push({ table, operation, values });
          const matched = matching(); matched.forEach((row) => Object.assign(row, values)); operation = 'select';
          return { data: matched[0] ?? null, error: null };
        }
        if (operation === 'delete') {
          writes.push({ table, operation, values });
          const matched = matching(); rows[table] = rows[table].filter((row) => !matched.includes(row)); operation = 'select';
          return { data: null, error: null };
        }
        return { data: table === 'website_collaborators' ? matching() : matching()[0] ?? null, error: null };
      }
      const query: any = {
        select: () => query,
        eq: (key: string, value: unknown) => { filters.push([key, value]); return query; },
        limit: () => query,
        insert: (input: any) => { operation = 'insert'; values = input; return query; },
        update: (input: any) => { operation = 'update'; values = input; return query; },
        delete: () => { operation = 'delete'; return query; },
        maybeSingle: async () => result(),
        single: async () => result(),
        then: (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject),
      };
      return query;
    },
  };
  return { db, rows, writes };
}
function workerFixture() {
  const f = memoryDb();
  f.rows.customer_workspaces.push({ id: 'workspace', tenant_id: 'tenant', organization_id: 'organization', slug: 'business', display_name: 'Business', owner_email: 'owner@example.com', provisioned_by: 'staff-actor', status: 'provisioning', metadata: {} });
  f.rows.organizations.push({ id: 'organization', name: 'Business' });
  f.rows.user_websites.push({ id: 'website', organization_id: 'organization', user_id: null });
  f.rows.organization_users.push({ organization_id: 'organization', user_id: 'staff-actor', role: 'org_admin', status: 'active' });
  mocks.admin.mockResolvedValue(f.db);
  return f;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ id: 'staff-actor', role: 'staff' });
  mocks.website.mockResolvedValue({ ok: true, websiteId: 'website', builderUrl, publicUrl: null });
  mocks.enqueue.mockResolvedValue({ id: 'job' });
  mocks.subscription.mockResolvedValue({ status: 'active', plan: 'professional' });
});

describe('verified staff provisioning binds only the new organization', () => {
  it('ignores a request actor, grants the verified staff exact-org membership and grants no global profile role', async () => {
    const f = memoryDb(); mocks.admin.mockResolvedValue(f.db);
    const result = await POST(new NextRequest('https://admin.example/api/platform/workspaces/provision', {
      method: 'POST', body: JSON.stringify({ displayName: 'Business', slug: 'business', provisionedByUserId: 'attacker', actorId: 'attacker' }),
    }));
    expect(result.status).toBe(201);
    expect(f.rows.organization_users).toEqual([expect.objectContaining({ organization_id: 'organization', user_id: 'staff-actor', role: 'org_admin', status: 'active' })]);
    expect(f.rows.customer_workspaces[0].provisioned_by).toBe('staff-actor');
    expect(f.writes.some((write) => write.table === 'profiles')).toBe(false);
    expect(mocks.enqueue).toHaveBeenCalledOnce();
    f.rows.user_websites.push({ id: 'website', organization_id: 'organization', user_id: null }, { id: 'other', organization_id: 'other-organization', user_id: null });
    expect(await canManageHostedWebsite(f.db, 'website', 'staff-actor')).toBe(true);
    expect(await canManageHostedWebsite(f.db, 'other', 'staff-actor')).toBe(false);
  });
  it('honors a bounded website collaborator grant without granting access to other sites', async () => {
    const f = workerFixture();
    f.rows.profiles.push({ id: 'customer', role: 'student', email: 'customer@example.com' });
    f.rows.user_websites.push({ id: 'other', organization_id: 'other-organization', user_id: null });
    f.rows.website_collaborators.push({ website_id: 'website', user_id: 'customer' });
    expect(await canManageHostedWebsite(f.db, 'website', 'customer')).toBe(true);
    expect(await canManageHostedWebsite(f.db, 'other', 'customer')).toBe(false);
    f.rows.website_collaborators[0].user_id = null;
    f.rows.website_collaborators[0].email = 'CUSTOMER@example.com';
    expect(await canManageHostedWebsite(f.db, 'website', 'customer')).toBe(true);
    expect(await canManageHostedWebsite(f.db, 'other', 'customer')).toBe(false);
  });
  it('does not queue success without the membership insertion receipt', async () => {
    const f = memoryDb({ membershipReceiptMissing: true }); mocks.admin.mockResolvedValue(f.db);
    expect(await provisionWorkspace({ displayName: 'Business', slug: 'business', provisionedByUserId: 'staff-actor' })).toMatchObject({ ok: false });
    expect(f.rows.customer_workspaces).toHaveLength(0);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it('rejects a nonstaff stored profile before creating any resources', async () => {
    const f = memoryDb(); f.rows.profiles[0].role = 'student'; mocks.admin.mockResolvedValue(f.db);
    expect(await provisionWorkspace({ displayName: 'Business', slug: 'business', provisionedByUserId: 'staff-actor' })).toMatchObject({ ok: false });
    expect(f.writes).toHaveLength(0);
  });
});

describe('async readiness uses the actual hosted editor authorization', () => {
  it('keeps an unclaimed customer pending while a scoped staff editor is genuinely accessible', async () => {
    const f = workerFixture();
    await processWorkspaceProvision(job);
    expect(await canManageHostedWebsite(f.db, 'website', 'staff-actor')).toBe(true);
    expect(f.rows.customer_workspaces[0]).toMatchObject({ status: 'pending', workspace_url: builderUrl, provisioned_at: null,
      metadata: { editor_ready: true, editor_actor_id: 'staff-actor', owner_onboarding: 'unclaimed' } });
    expect(f.rows.user_websites[0].user_id).toBeNull();
    expect(mocks.emit).not.toHaveBeenCalled();
  });
  it.each([null, { role: 'org_admin', status: 'revoked' }, { role: 'report_viewer', status: 'active' }])('does not claim editor readiness with missing or restricted membership (%j)', async (membership) => {
    const f = workerFixture(); f.rows.organization_users = membership ? [{ organization_id: 'organization', user_id: 'staff-actor', ...membership }] : [];
    await processWorkspaceProvision(job);
    expect(await canManageHostedWebsite(f.db, 'website', 'staff-actor')).toBe(false);
    expect(f.rows.customer_workspaces[0]).toMatchObject({ status: 'pending', workspace_url: null, metadata: { editor_ready: false, owner_onboarding: 'unclaimed' } });
    expect(mocks.emit).not.toHaveBeenCalled();
  });
  it('does not label a scoped staff editor ready without a real builder entitlement', async () => {
    const f = workerFixture(); mocks.subscription.mockResolvedValue(null);
    await processWorkspaceProvision(job);
    expect(await canManageHostedWebsite(f.db, 'website', 'staff-actor')).toBe(true);
    expect(f.rows.customer_workspaces[0]).toMatchObject({ status: 'pending', workspace_url: null, metadata: { editor_ready: false } });
    expect(mocks.emit).not.toHaveBeenCalled();
  });
  it('never trusts a payload actor or upgrades the staff profile', async () => {
    const f = workerFixture(); f.rows.customer_workspaces[0].provisioned_by = null;
    await processWorkspaceProvision({ ...job, payload: { ...job.payload, actorId: 'staff-actor', provisioned_by: 'staff-actor' } });
    expect(f.rows.customer_workspaces[0].metadata.editor_ready).toBe(false);
    expect(f.writes.some((write) => ['organization_users', 'profiles'].includes(write.table))).toBe(false);
  });
  it('requires the exact website ownership receipt before changing workspace readiness', async () => {
    const f = workerFixture(); f.rows.user_websites[0].organization_id = 'unrelated';
    await expect(processWorkspaceProvision(job)).rejects.toThrow('ownership receipt');
    expect(f.writes).toHaveLength(0);
    expect(mocks.emit).not.toHaveBeenCalled();
  });
  it('keeps a claimed but nonentitled owner pending without falsely calling ownership unclaimed', async () => {
    const f = workerFixture(); f.rows.user_websites[0].user_id = 'customer-owner'; mocks.subscription.mockResolvedValue(null);
    await processWorkspaceProvision(job);
    expect(f.rows.customer_workspaces[0]).toMatchObject({ status: 'pending', workspace_url: null, metadata: { editor_ready: false, owner_onboarding: 'claimed' } });
    expect(mocks.emit).not.toHaveBeenCalled();
  });
  it('retains paid completion and idempotency after a real owner has claimed the editor', async () => {
    const f = workerFixture(); f.rows.user_websites[0].user_id = 'customer-owner';
    await processWorkspaceProvision(job);
    expect(await canManageHostedWebsite(f.db, 'website', 'customer-owner')).toBe(true);
    expect(f.rows.customer_workspaces[0]).toMatchObject({ status: 'active', trial_ends_at: null,
      metadata: { editor_ready: true, editor_actor_id: 'customer-owner', owner_onboarding: 'claimed', paid_provisioning: true } });
    expect(mocks.emit).toHaveBeenCalledOnce();
    const readinessWrites = () => f.writes.filter((write) => write.table === 'customer_workspaces');
    expect(readinessWrites()).toHaveLength(1);
    await processWorkspaceProvision(job);
    expect(readinessWrites()).toHaveLength(1);
    expect(f.rows.provisioning_events).toHaveLength(1);
  });
});
