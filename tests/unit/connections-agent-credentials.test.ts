/**
 * The agent credential helper — PARIS's proof path through a user's
 * connected GitHub. Pins the denial contract: no connection → no
 * credential, revoked → no credential, missing vault entry → no
 * credential, expired without refresh → no credential. And the happy
 * paths: a live token is returned (and the use is stamped), and an
 * expired token with a refresh grant is renewed transparently.
 */
import { describe, expect, it, vi } from 'vitest';
import { getConnectionCredential, getGitHubConnectionCredential } from '@/lib/connections/agent-credentials';
import { createFakeDb, createFakeSecrets, fakeConnectionRow } from './connections-fakes';

const NOW = new Date('2026-12-23T20:00:00.000Z');

function deps(fake: ReturnType<typeof createFakeDb>, secretsFake: ReturnType<typeof createFakeSecrets>) {
  return {
    db: fake.db as never,
    secrets: secretsFake.secrets,
    now: () => NOW,
    getSecretValue: async (key: string) => (key.endsWith('CLIENT_ID') ? 'cid' : 'csecret'),
    fetchFn: vi.fn(async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'sbp_FRESH', refresh_token: 'sbr_FRESH', expires_in: 3600 }),
      }) as Response,
    ) as never,
  };
}

describe('getConnectionCredential denial paths', () => {
  it('denies when the user has no connection at all', async () => {
    const fake = createFakeDb();
    await expect(
      getConnectionCredential(deps(fake, createFakeSecrets()), { userId: 'user-1', provider: 'github' }),
    ).rejects.toMatchObject({ code: 'CONNECTION_NOT_FOUND' });
  });

  it('denies when the only connection was revoked', async () => {
    const fake = createFakeDb([
      fakeConnectionRow({ status: 'revoked', revoked_at: '2026-12-23T19:00:00.000Z' }),
    ]);
    await expect(
      getGitHubConnectionCredential(deps(fake, createFakeSecrets()), 'user-1'),
    ).rejects.toMatchObject({ code: 'CONNECTION_REVOKED' });
  });

  it('denies when the vault entry behind a connected row is missing', async () => {
    const fake = createFakeDb([fakeConnectionRow()]);
    await expect(
      getGitHubConnectionCredential(deps(fake, createFakeSecrets()), 'user-1'),
    ).rejects.toMatchObject({ code: 'CONNECTION_SECRET_MISSING' });
  });

  it('denies an expired token that has no refresh grant', async () => {
    const stored = fakeConnectionRow({ provider: 'supabase', token_expires_at: '2026-12-23T19:00:00.000Z' });
    const fake = createFakeDb([stored]);
    const secretsFake = createFakeSecrets();
    secretsFake.store.set(stored.secret_key, 'sbp_OLD');
    await expect(
      getConnectionCredential(deps(fake, secretsFake), { userId: 'user-1', provider: 'supabase' }),
    ).rejects.toMatchObject({ code: 'CONNECTION_TOKEN_EXPIRED' });
  });
});

describe('getConnectionCredential happy paths', () => {
  it('returns the stored GitHub token and stamps last_used_at', async () => {
    const stored = fakeConnectionRow();
    const fake = createFakeDb([stored]);
    const secretsFake = createFakeSecrets();
    secretsFake.store.set(stored.secret_key, 'gho_LIVE');

    const credential = await getGitHubConnectionCredential(deps(fake, secretsFake), 'user-1');
    expect(credential.token).toBe('gho_LIVE');
    expect(credential.externalAccountLogin).toBe('octocat');
    expect(credential.scopes).toEqual(['repo', 'read:user']);
    expect(fake.rows[0].last_used_at).toBe(NOW.toISOString());
  });

  it('refreshes an expired Supabase token, stores the new one, and returns it', async () => {
    const stored = fakeConnectionRow({
      provider: 'supabase',
      secret_key: 'CONN_SUPABASE_00000000000040008000000000000001',
      refresh_secret_key: 'CONN_SUPABASE_00000000000040008000000000000001_REFRESH',
      token_expires_at: '2026-12-23T19:00:00.000Z',
      scopes: [],
    });
    const fake = createFakeDb([stored]);
    const secretsFake = createFakeSecrets();
    secretsFake.store.set(stored.secret_key, 'sbp_OLD');
    secretsFake.store.set(stored.refresh_secret_key!, 'sbr_OLD');

    const credential = await getConnectionCredential(deps(fake, secretsFake), {
      userId: 'user-1',
      provider: 'supabase',
    });
    expect(credential.token).toBe('sbp_FRESH');
    expect(secretsFake.store.get(stored.secret_key)).toBe('sbp_FRESH');
    expect(secretsFake.store.get(stored.refresh_secret_key!)).toBe('sbr_FRESH');
    expect(fake.rows[0].token_expires_at).toBe('2026-12-23T21:00:00.000Z');
  });
});
