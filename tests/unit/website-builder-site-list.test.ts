import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ user: { id: 'owner' } as { id: string } | null, allowed: true, query: vi.fn(), admin: vi.fn(), publicationError: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: mocks.user } }) }, from: mocks.query,
}) }));
vi.mock('@/lib/apps/website-builder-access', () => ({ getWebsiteBuilderAccess: async () => ({ allowed: mocks.allowed }) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.admin }));
import { GET } from '@/apps/marketing/app/api/apps/website-builder/site-list/route';

beforeEach(() => {
  vi.clearAllMocks(); mocks.user = { id: 'owner' }; mocks.allowed = true; mocks.publicationError = null;
  const query = { select: vi.fn(() => query), eq: vi.fn(() => query), order: vi.fn(() => query),
    limit: vi.fn(async () => ({ data: [{ id: 'site', site_name: 'Acme', subdomain: 'acme-training', is_published: true }] })),
  };
  mocks.query.mockReturnValue(query);
  mocks.admin.mockResolvedValue({ from: () => ({ select: () => ({ in: async () => ({
    data: [{ website_id: 'site', subdomain: 'acme' }], error: mocks.publicationError,
  }) }) }) });
});

describe('owner-scoped Website Builder list API', () => {
  it('returns the published snapshot address independently of the current draft address', async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledWith('user_websites');
    expect(mocks.query.mock.results[0].value.eq).toHaveBeenCalledWith('user_id', 'owner');
    expect((await response.json()).websites[0]).toMatchObject({
      subdomain: 'acme-training', publishedSubdomain: 'acme', publicUrl: '/sites/acme',
    });
  });
  it('rejects anonymous or unsubscribed requests before reading publication identities', async () => {
    mocks.user = null;
    expect((await GET()).status).toBe(401);
    mocks.user = { id: 'owner' }; mocks.allowed = false;
    expect((await GET()).status).toBe(403);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it('reports publication lookup failure without inventing a link from the draft', async () => {
    mocks.publicationError = { message: 'unavailable' };
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty('websites');
  });
});
