/**
 * Connected-account registry: the token indirection is the whole
 * point. These tests pin that a token value NEVER lands in a registry
 * row (only the vault key name), that reconnect retires the old grant,
 * and that revoke destroys the stored credential.
 */
import { describe, expect, it } from 'vitest';
import {
  createConnection,
  deriveConnectionSecretKey,
  listConnections,
  revokeConnection,
} from '@/lib/connections/registry';
import { toPublicStatus } from '@/lib/connections/types';
import { createFakeDb, createFakeSecrets, fakeConnectionRow } from './connections-fakes';

const ACCESS_TOKEN = 'gho_SECRET_TOKEN_VALUE';
const REFRESH_TOKEN = 'ghr_SECRET_REFRESH_VALUE';
const FIXED_NOW = new Date('2026-12-23T20:00:00.000Z');
const CONN_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

function deps(fake = createFakeDb(), secrets = createFakeSecrets()) {
  return {
    fake,
    secretsFake: secrets,
    registryDeps: {
      db: fake.db as never,
      secrets: secrets.secrets,
      newId: () => CONN_ID,
      now: () => FIXED_NOW,
    },
  };
}

const githubTokens = {
  accessToken: ACCESS_TOKEN,
  refreshToken: REFRESH_TOKEN,
  expiresIn: 3600,
  scopes: ['repo', 'read:user'],
  tokenType: 'bearer',
};
const identity = { accountId: '424242', login: 'octocat', name: 'The Octocat' };

describe('deriveConnectionSecretKey', () => {
  it('produces keys the platform_secrets RPC accepts', () => {
    const key = deriveConnectionSecretKey('github', CONN_ID, 'access');
    expect(key).toMatch(/^[A-Z][A-Z0-9_]{1,127}$/);
    expect(key).toBe('CONN_GITHUB_3F2504E04F8941D39A0C0305E82C3301');
    expect(deriveConnectionSecretKey('supabase', CONN_ID, 'refresh')).toBe(
      'CONN_SUPABASE_3F2504E04F8941D39A0C0305E82C3301_REFRESH',
    );
  });
});

describe('createConnection', () => {
  it('stores the token ONLY in the vault; the row holds key names', async () => {
    const { fake, secretsFake, registryDeps } = deps();
    const row = await createConnection(registryDeps, {
      userId: 'user-1',
      tenantId: 'tenant-1',
      provider: 'github',
      tokens: githubTokens,
      identity,
    });

    expect(row.status).toBe('connected');
    expect(row.secretKey).toBe('CONN_GITHUB_3F2504E04F8941D39A0C0305E82C3301');
    expect(row.refreshSecretKey).toBe('CONN_GITHUB_3F2504E04F8941D39A0C0305E82C3301_REFRESH');
    expect(row.tokenExpiresAt).toBe('2026-12-23T21:00:00.000Z');

    const inserted = fake.inserts[0] as unknown as Record<string, unknown>;
    expect(JSON.stringify(inserted)).not.toContain(ACCESS_TOKEN);
    expect(JSON.stringify(inserted)).not.toContain(REFRESH_TOKEN);
    expect(secretsFake.store.get(row.secretKey)).toBe(ACCESS_TOKEN);
    expect(secretsFake.store.get(row.refreshSecretKey!)).toBe(REFRESH_TOKEN);
  });

  it('cleans up the vault entries when the row insert fails', async () => {
    const failing = createFakeDb([], { failInsert: true });
    const { secretsFake, registryDeps } = deps(failing);
    await expect(
      createConnection(registryDeps, {
        userId: 'user-1',
        tenantId: null,
        provider: 'github',
        tokens: githubTokens,
        identity,
      }),
    ).rejects.toMatchObject({ code: 'CONNECTION_STORE_FAILED' });
    expect(secretsFake.store.size).toBe(0);
  });

  it('reconnecting the same account revokes the old grant and destroys its credential', async () => {
    const oldRow = fakeConnectionRow();
    const fake = createFakeDb([oldRow]);
    const { secretsFake, registryDeps } = deps(fake);
    secretsFake.store.set(oldRow.secret_key, 'gho_OLD_TOKEN');

    const row = await createConnection(registryDeps, {
      userId: 'user-1',
      tenantId: null,
      provider: 'github',
      tokens: { ...githubTokens, accessToken: 'gho_NEW_TOKEN', refreshToken: null },
      identity,
    });

    const old = fake.rows.find((r) => r.id === oldRow.id);
    expect(old?.status).toBe('revoked');
    expect(old?.revoked_at).not.toBeNull();
    expect(secretsFake.store.has(oldRow.secret_key)).toBe(false);
    expect(row.status).toBe('connected');
    expect(secretsFake.store.get(row.secretKey)).toBe('gho_NEW_TOKEN');
    const live = fake.rows.filter((r) => r.status === 'connected');
    expect(live).toHaveLength(1);
  });
});

describe('revokeConnection', () => {
  it('marks the row revoked and destroys both vault entries', async () => {
    const stored = fakeConnectionRow({
      refresh_secret_key: 'CONN_GITHUB_00000000000040008000000000000001_REFRESH',
    });
    const fake = createFakeDb([stored]);
    const { secretsFake, registryDeps } = deps(fake);
    secretsFake.store.set(stored.secret_key, ACCESS_TOKEN);
    secretsFake.store.set(stored.refresh_secret_key!, REFRESH_TOKEN);

    const listed = await listConnections(registryDeps, 'user-1');
    const revoked = await revokeConnection(registryDeps, listed[0]);

    expect(revoked.status).toBe('revoked');
    expect(fake.rows[0].status).toBe('revoked');
    expect(secretsFake.store.size).toBe(0);
    expect(secretsFake.removed).toContain(stored.secret_key);
    expect(secretsFake.removed).toContain(stored.refresh_secret_key);
  });
});

describe('toPublicStatus', () => {
  it('exposes no secret key names and no token-shaped fields', async () => {
    const { registryDeps } = deps();
    const row = await createConnection(registryDeps, {
      userId: 'user-1',
      tenantId: null,
      provider: 'supabase',
      tokens: { accessToken: 'sbp_SECRET', refreshToken: null, expiresIn: null, scopes: [], tokenType: 'bearer' },
      identity: { accountId: 'org-1', login: 'acme', name: 'Acme' },
    });
    const pub = toPublicStatus(row);
    expect(JSON.stringify(pub)).not.toContain('sbp_SECRET');
    expect(JSON.stringify(pub)).not.toContain('CONN_SUPABASE');
    expect(pub).not.toHaveProperty('secretKey');
    expect(pub).not.toHaveProperty('refreshSecretKey');
    expect(pub.externalAccountLogin).toBe('acme');
  });
});
