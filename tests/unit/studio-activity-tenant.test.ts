import { describe, expect, it, vi } from 'vitest';
import {
  resolveStudioActivityTenantIdForUser,
  resolveTenantIdForUser,
} from '@/lib/platform/resolve-tenant-for-user';

const admin = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: admin }));

type Lookup = { data: unknown; error: { message: string } | null };

function mockTenantLookups(overrides: Record<string, Lookup>) {
  const tables: string[] = [];
  admin.mockResolvedValue({
    from(table: string) {
      tables.push(table);
      const record = overrides[table] ?? { data: null, error: null };
      const chain = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => Promise.resolve(record),
        then: (resolve: (value: Lookup) => unknown) => resolve(record),
      };
      return chain;
    },
  });
  return tables;
}

const refused = { data: null, error: { message: 'private lookup failure' } };

describe('Studio activity tenant evidence', () => {
  it('rejects an unverified profile instead of falling back to actor scope', async () => {
    const tables = mockTenantLookups({ profiles: refused });
    await expect(resolveStudioActivityTenantIdForUser('actor')).rejects.toThrow(/^STUDIO_AGENT_TENANT_UNVERIFIED$/);
    expect(tables).toEqual(['profiles']);
  });

  it('requires the organization and both membership paths to complete authoritatively', async () => {
    for (const overrides of [
      { profiles: { data: { organization_id: 'org' }, error: null }, organizations: refused },
      { tenant_memberships: refused },
      { tenant_members: refused },
      { tenant_memberships: { data: [{ tenant_id: 'tenant' }], error: null }, organizations: refused },
      { tenant_members: { data: [{ tenant_id: 'tenant' }], error: null }, organizations: refused },
    ]) {
      mockTenantLookups(overrides as Record<string, Lookup>);
      await expect(resolveStudioActivityTenantIdForUser('actor')).rejects.toThrow(/^STUDIO_AGENT_TENANT_UNVERIFIED$/);
    }
  });

  it('returns a verified tenant or null only when actor scope is substantiated', async () => {
    mockTenantLookups({ profiles: { data: { tenant_id: 'verified-tenant' }, error: null } });
    await expect(resolveStudioActivityTenantIdForUser('actor')).resolves.toBe('verified-tenant');
    const tables = mockTenantLookups({});
    await expect(resolveStudioActivityTenantIdForUser('actor')).resolves.toBeNull();
    expect(tables).toEqual(['profiles', 'tenant_memberships', 'tenant_members']);
  });

  it('leaves unrelated legacy billing lookup behavior unchanged', async () => {
    mockTenantLookups({ profiles: refused });
    await expect(resolveTenantIdForUser('actor')).resolves.toBeNull();
  });
});
