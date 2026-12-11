// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const actor = '55555555-0000-4000-8000-000000000001';
const id = '55555555-0000-4000-8000-000000000002';
const mocks = vi.hoisted(() => ({ admin: vi.fn(), tenant: vi.fn(), auth: vi.fn() }));
vi.mock('@/lib/admin/guards', () => ({ apiRequireRoles: mocks.auth }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.admin }));
vi.mock('@/lib/platform/resolve-tenant-for-user', () => ({ resolveStudioActivityTenantIdForUser: mocks.tenant }));
import { GET } from '@/apps/admin/app/api/admin/dev-studio/runs/[runId]/route';

describe('private Studio team review storage', () => {
  it.each([
    { owner: 'different-operator', tenant: 'original-workspace' },
    { owner: actor, tenant: 'other-workspace' },
  ])('checks both the owner and current workspace before returning an administrative run', async ({ owner, tenant }) => {
    mocks.auth.mockResolvedValue({ id: actor, effectiveRoles: ['super_admin'] });
    mocks.tenant.mockResolvedValue(tenant);
    const run = { user_id: owner, organization_id: 'original-workspace', context: { mode: 'owned-team-review' } };
    const from = vi.fn(() => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: run }) }) }),
    }));
    mocks.admin.mockResolvedValue({ from });
    const response = await GET(new NextRequest('http://localhost/api/admin/dev-studio/runs/' + id), {
      params: Promise.resolve({ runId: id }),
    });
    expect(response.status).toBe(404);
    expect(from).toHaveBeenCalledExactlyOnceWith('studio_runs');
  });
});
