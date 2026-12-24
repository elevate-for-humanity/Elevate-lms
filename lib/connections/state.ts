/**
 * OAuth state for connected accounts.
 *
 * Modeled on lib/integrations/quickbooks-oauth-state.ts (HMAC-signed,
 * TTL-bound, timing-safe compare), extended to carry the binding the
 * callback must prove before it stores anything: which provider, which
 * platform user started the flow, and which tenant they acted for.
 * A state minted for one user/provider can never complete a connection
 * for another — the callback compares the payload against the session.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ConnectionProvider } from './types';

export const CONNECTION_STATE_TTL_MS = 10 * 60 * 1000;

export interface ConnectionStatePayload {
  v: 1;
  provider: ConnectionProvider;
  userId: string;
  tenantId: string | null;
  nonce: string;
  iat: number;
}

function sign(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('base64url');
}

export function createConnectionState(
  secret: string,
  input: { provider: ConnectionProvider; userId: string; tenantId: string | null },
  now = Date.now(),
): string {
  const payload: ConnectionStatePayload = {
    v: 1,
    provider: input.provider,
    userId: input.userId,
    tenantId: input.tenantId,
    nonce: randomBytes(24).toString('base64url'),
    iat: now,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(secret, body)}`;
}

export function verifyConnectionState(
  state: string,
  secret: string,
  expected: { provider: ConnectionProvider; userId: string },
  now = Date.now(),
): ConnectionStatePayload | null {
  if (typeof state !== 'string' || !state) return null;
  const dot = state.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = state.slice(0, dot);
  const signature = state.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]+$/.test(body) || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return null;

  const expectedSignature = sign(secret, body);
  let actual: Buffer;
  let wanted: Buffer;
  try {
    actual = Buffer.from(signature, 'base64url');
    wanted = Buffer.from(expectedSignature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) return null;

  let payload: ConnectionStatePayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ConnectionStatePayload;
  } catch {
    return null;
  }
  if (!payload || payload.v !== 1) return null;
  if (payload.provider !== expected.provider) return null;
  if (payload.userId !== expected.userId) return null;
  if (typeof payload.iat !== 'number' || !Number.isSafeInteger(payload.iat)) return null;
  if (payload.iat > now || now - payload.iat > CONNECTION_STATE_TTL_MS) return null;
  if (typeof payload.nonce !== 'string' || payload.nonce.length < 16) return null;
  return payload;
}
