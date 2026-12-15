import { describe, expect, it } from 'vitest';
import { findPhoneSystemExtension } from '@/lib/phone/system-recipient';
import { phoneRoutingDatabase } from '../fixtures/phone-routing-database';

const workspaces = [
  { id: 'platform', phone_system_id: 'system', tenant_id: null },
  { id: 'team', phone_system_id: 'system', tenant_id: 'tenant' },
  { id: 'other-system', phone_system_id: 'foreign', tenant_id: 'foreign-tenant' },
];
const assigned = { id: 'operator', workspace_id: 'platform', extension: '100', enabled: true, profile_id: 'owner' };
function fixture(extensions: Record<string, any>[]) {
  return phoneRoutingDatabase({ communication_workspaces: workspaces, communication_extensions: extensions });
}

describe('phone system recipient resolution', () => {
  it('finds the one assigned extension without requiring a singleton workspace', async () => {
    const { db, reads } = fixture([assigned]);
    expect(await findPhoneSystemExtension(db, 'system', '100')).toMatchObject(assigned);
    expect(reads).toHaveLength(1);
    expect(reads[0].filters).toContainEqual(['communication_workspaces.phone_system_id', 'system']);
    expect(reads[0].filters).toContainEqual(['enabled', true]);
  });

  it('preserves an enabled tenant workspace assignment on a shared phone system', async () => {
    const { db } = fixture([{ ...assigned, workspace_id: 'team' }]);
    expect(await findPhoneSystemExtension(db, 'system', '100')).toMatchObject({ workspace_id: 'team', profile_id: 'owner' });
  });

  it('rejects two enabled destinations for the same system and extension', async () => {
    const { db } = fixture([assigned, { ...assigned, id: 'duplicate', workspace_id: 'team', profile_id: 'other-owner' }]);
    await expect(findPhoneSystemExtension(db, 'system', '100')).rejects.toThrow('extension_lookup_unavailable');
  });

  it('does not let a foreign phone system shadow the configured recipient', async () => {
    const { db } = fixture([{ ...assigned, id: 'foreign', workspace_id: 'other-system' }, assigned]);
    expect(await findPhoneSystemExtension(db, 'system', '100')).toMatchObject({ id: 'operator', workspace_id: 'platform' });
  });

  it.each([
    ['foreign system', { ...assigned, workspace_id: 'other-system' }],
    ['disabled extension', { ...assigned, enabled: false }],
    ['different extension', { ...assigned, extension: '101' }],
    ['missing workspace', { ...assigned, workspace_id: 'missing' }],
  ])('does not route to a %s', async (_label, row) => {
    const { db } = fixture([row]);
    expect(await findPhoneSystemExtension(db, 'system', '100')).toBeNull();
  });

  it('keeps a missing profile unassigned instead of substituting another owner', async () => {
    const { db } = fixture([{ ...assigned, profile_id: null }]);
    expect(await findPhoneSystemExtension(db, 'system', '100')).toMatchObject({ profile_id: null });
  });

  it.each([
    { communication_workspaces: null },
    { communication_workspaces: [{ id: 'platform', phone_system_id: 'system' }] },
    { communication_workspaces: { id: 'platform', phone_system_id: 'foreign' } },
    { workspace_id: 'different' },
    { enabled: false },
    { extension: '101' },
  ])('rejects inconsistent returned relationship evidence %#', async patch => {
    const data = { ...assigned, communication_workspaces: { id: 'platform', phone_system_id: 'system' }, ...patch };
    const query: any = { select: () => query, eq: () => query, maybeSingle: async () => ({ data, error: null }) };
    await expect(findPhoneSystemExtension({ from: () => query }, 'system', '100')).rejects.toThrow('extension_lookup_unavailable');
  });
});
