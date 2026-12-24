/**
 * Connected-account OAuth state: the callback's only proof that a
 * connect flow belongs to the user who started it. Pins the HMAC
 * binding (provider + user), the TTL, and tamper rejection.
 */
import { describe, expect, it } from 'vitest';
import {
  CONNECTION_STATE_TTL_MS,
  createConnectionState,
  verifyConnectionState,
} from '@/lib/connections/state';

const SECRET = 'test-state-secret';
const NOW = Date.parse('2026-12-23T20:00:00.000Z');

describe('connection OAuth state', () => {
  it('round-trips provider, user and tenant for the rightful session', () => {
    const state = createConnectionState(
      SECRET,
      { provider: 'github', userId: 'user-1', tenantId: 'tenant-1' },
      NOW,
    );
    const payload = verifyConnectionState(state, SECRET, { provider: 'github', userId: 'user-1' }, NOW + 1000);
    expect(payload).not.toBeNull();
    expect(payload?.provider).toBe('github');
    expect(payload?.userId).toBe('user-1');
    expect(payload?.tenantId).toBe('tenant-1');
  });

  it('rejects a state presented by a different user', () => {
    const state = createConnectionState(SECRET, { provider: 'github', userId: 'user-1', tenantId: null }, NOW);
    expect(
      verifyConnectionState(state, SECRET, { provider: 'github', userId: 'user-2' }, NOW + 1000),
    ).toBeNull();
  });

  it('rejects a state minted for a different provider', () => {
    const state = createConnectionState(SECRET, { provider: 'github', userId: 'user-1', tenantId: null }, NOW);
    expect(
      verifyConnectionState(state, SECRET, { provider: 'supabase', userId: 'user-1' }, NOW + 1000),
    ).toBeNull();
  });

  it('rejects a tampered payload and a wrong secret', () => {
    const state = createConnectionState(SECRET, { provider: 'supabase', userId: 'user-1', tenantId: null }, NOW);
    const [body, signature] = state.split('.');
    const forgedBody = Buffer.from(
      JSON.stringify({ v: 1, provider: 'supabase', userId: 'attacker', tenantId: null, nonce: 'x'.repeat(32), iat: NOW }),
      'utf8',
    ).toString('base64url');
    expect(
      verifyConnectionState(`${forgedBody}.${signature}`, SECRET, { provider: 'supabase', userId: 'attacker' }, NOW + 1000),
    ).toBeNull();
    expect(
      verifyConnectionState(state, 'another-secret', { provider: 'supabase', userId: 'user-1' }, NOW + 1000),
    ).toBeNull();
    expect(body.length).toBeGreaterThan(0);
  });

  it('rejects an expired state and garbage input', () => {
    const state = createConnectionState(SECRET, { provider: 'github', userId: 'user-1', tenantId: null }, NOW);
    expect(
      verifyConnectionState(state, SECRET, { provider: 'github', userId: 'user-1' }, NOW + CONNECTION_STATE_TTL_MS + 1),
    ).toBeNull();
    expect(verifyConnectionState('not-a-state', SECRET, { provider: 'github', userId: 'user-1' }, NOW)).toBeNull();
    expect(verifyConnectionState('', SECRET, { provider: 'github', userId: 'user-1' }, NOW)).toBeNull();
  });
});
