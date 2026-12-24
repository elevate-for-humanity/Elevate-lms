/**
 * Connected-account registry: CRUD over public.user_external_connections
 * with the token indirection enforced in one place.
 *
 * Invariants this module owns:
 *  - A registry row NEVER contains a token value — only the
 *    platform_secrets key names (see secret-store.ts). Writes put the
 *    secret in the vault FIRST and the row second; if the row insert
 *    fails, the just-written secrets are removed again.
 *  - Reconnecting the same external account revokes the previous
 *    connection (and destroys its stored credential) before the new
 *    row is written, so the partial unique index never trips and no
 *    stale credential survives.
 *  - Revoking a connection destroys its vault entries; a revoked row
 *    can never yield a credential again (agent-credentials.ts also
 *    refuses on status, defense in depth).
 */

import { randomUUID } from 'node:crypto';
import type { ConnectionSecretStore } from './secret-store';
import {
  ConnectionError,
  type ConnectionProvider,
  type ConnectionRow,
  type ExternalIdentity,
  type ProviderTokens,
} from './types';

const TABLE = 'user_external_connections';

/** Minimal fluent surface of the Supabase client the registry uses. */
export interface ConnectionDb {
  from: (table: string) => any;
}

export interface RegistryDeps {
  db: ConnectionDb;
  secrets: ConnectionSecretStore;
  newId?: () => string;
  now?: () => Date;
}

const PLATFORM_SECRET_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,127}$/;

/**
 * platform_secrets keys must match ^[A-Z][A-Z0-9_]{1,127}$ (enforced by
 * set_platform_secret). The connection id's hex digits satisfy it.
 */
export function deriveConnectionSecretKey(
  provider: ConnectionProvider,
  connectionId: string,
  kind: 'access' | 'refresh',
): string {
  const hex = connectionId.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  const key = `CONN_${provider.toUpperCase()}_${hex}${kind === 'refresh' ? '_REFRESH' : ''}`;
  if (!PLATFORM_SECRET_KEY_PATTERN.test(key)) {
    throw new ConnectionError('CONNECTION_SECRET_KEY_INVALID');
  }
  return key;
}

interface DbRow {
  id: string;
  user_id: string;
  tenant_id: string | null;
  provider: ConnectionProvider;
  external_account_id: string;
  external_account_login: string | null;
  external_account_name: string | null;
  scopes: string[] | null;
  status: ConnectionRow['status'];
  secret_key: string;
  refresh_secret_key: string | null;
  token_expires_at: string | null;
  metadata: Record<string, unknown> | null;
  connected_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export function mapConnectionRow(row: DbRow): ConnectionRow {
  return {
    id: row.id,
    userId: row.user_id,
    tenantId: row.tenant_id,
    provider: row.provider,
    externalAccountId: row.external_account_id,
    externalAccountLogin: row.external_account_login,
    externalAccountName: row.external_account_name,
    scopes: row.scopes ?? [],
    status: row.status,
    secretKey: row.secret_key,
    refreshSecretKey: row.refresh_secret_key,
    tokenExpiresAt: row.token_expires_at,
    metadata: row.metadata ?? {},
    connectedAt: row.connected_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function expiresAtFrom(tokens: ProviderTokens, now: Date): string | null {
  if (!tokens.expiresIn || tokens.expiresIn <= 0) return null;
  return new Date(now.getTime() + tokens.expiresIn * 1000).toISOString();
}

export async function findConnection(
  deps: RegistryDeps,
  input: { userId: string; provider: ConnectionProvider; externalAccountId?: string },
): Promise<ConnectionRow | null> {
  let query = deps.db
    .from(TABLE)
    .select('*')
    .eq('user_id', input.userId)
    .eq('provider', input.provider)
    .eq('status', 'connected')
    .order('connected_at', { ascending: false })
    .limit(1);
  if (input.externalAccountId) query = query.eq('external_account_id', input.externalAccountId);
  const { data, error } = await query.maybeSingle();
  if (error) throw new ConnectionError('CONNECTION_LOOKUP_FAILED');
  return data ? mapConnectionRow(data as DbRow) : null;
}

/** Any row for the user+provider regardless of status (denial evidence). */
export async function findLatestConnectionAnyStatus(
  deps: RegistryDeps,
  input: { userId: string; provider: ConnectionProvider },
): Promise<ConnectionRow | null> {
  const { data, error } = await deps.db
    .from(TABLE)
    .select('*')
    .eq('user_id', input.userId)
    .eq('provider', input.provider)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new ConnectionError('CONNECTION_LOOKUP_FAILED');
  return data ? mapConnectionRow(data as DbRow) : null;
}

export async function listConnections(
  deps: RegistryDeps,
  userId: string,
): Promise<ConnectionRow[]> {
  const { data, error } = await deps.db
    .from(TABLE)
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw new ConnectionError('CONNECTION_LOOKUP_FAILED');
  return ((data ?? []) as DbRow[]).map(mapConnectionRow);
}

export async function getConnectionById(
  deps: RegistryDeps,
  input: { userId: string; connectionId: string },
): Promise<ConnectionRow | null> {
  const { data, error } = await deps.db
    .from(TABLE)
    .select('*')
    .eq('id', input.connectionId)
    .eq('user_id', input.userId)
    .maybeSingle();
  if (error) throw new ConnectionError('CONNECTION_LOOKUP_FAILED');
  return data ? mapConnectionRow(data as DbRow) : null;
}

/** Read the stored access token for a row. Server-side only. */
export async function readConnectionToken(
  deps: RegistryDeps,
  row: ConnectionRow,
): Promise<string | undefined> {
  return deps.secrets.get(row.secretKey);
}

async function destroyRowSecrets(deps: RegistryDeps, row: ConnectionRow): Promise<void> {
  await deps.secrets.remove(row.secretKey);
  if (row.refreshSecretKey) await deps.secrets.remove(row.refreshSecretKey);
}

export async function revokeConnection(
  deps: RegistryDeps,
  row: ConnectionRow,
): Promise<ConnectionRow> {
  const now = (deps.now ?? (() => new Date()))();
  if (row.status !== 'revoked') {
    const { error } = await deps.db
      .from(TABLE)
      .update({ status: 'revoked', revoked_at: now.toISOString(), updated_at: now.toISOString() })
      .eq('id', row.id)
      .eq('user_id', row.userId);
    if (error) throw new ConnectionError('CONNECTION_REVOKE_FAILED');
  }
  await destroyRowSecrets(deps, row);
  return { ...row, status: 'revoked', revokedAt: now.toISOString(), updatedAt: now.toISOString() };
}

export async function createConnection(
  deps: RegistryDeps,
  input: {
    userId: string;
    tenantId: string | null;
    provider: ConnectionProvider;
    tokens: ProviderTokens;
    identity: ExternalIdentity;
    metadata?: Record<string, unknown>;
  },
): Promise<ConnectionRow> {
  const now = (deps.now ?? (() => new Date()))();
  const newId = deps.newId ?? randomUUID;

  // Reconnect of the same external account: retire the previous grant
  // first so its credential is destroyed and the unique index is free.
  const existing = await findConnection(deps, {
    userId: input.userId,
    provider: input.provider,
    externalAccountId: input.identity.accountId,
  });
  if (existing) await revokeConnection(deps, existing);

  const id = newId();
  const secretKey = deriveConnectionSecretKey(input.provider, id, 'access');
  const refreshSecretKey = input.tokens.refreshToken
    ? deriveConnectionSecretKey(input.provider, id, 'refresh')
    : null;

  await deps.secrets.put(
    secretKey,
    input.tokens.accessToken,
    `Connected account token: ${input.provider} for user ${input.userId}`,
  );
  if (refreshSecretKey && input.tokens.refreshToken) {
    try {
      await deps.secrets.put(
        refreshSecretKey,
        input.tokens.refreshToken,
        `Connected account refresh token: ${input.provider} for user ${input.userId}`,
      );
    } catch (error) {
      await deps.secrets.remove(secretKey).catch(() => undefined);
      throw error;
    }
  }

  const insert = {
    id,
    user_id: input.userId,
    tenant_id: input.tenantId,
    provider: input.provider,
    external_account_id: input.identity.accountId,
    external_account_login: input.identity.login,
    external_account_name: input.identity.name,
    scopes: input.tokens.scopes,
    status: 'connected',
    secret_key: secretKey,
    refresh_secret_key: refreshSecretKey,
    token_expires_at: expiresAtFrom(input.tokens, now),
    metadata: input.metadata ?? {},
    connected_at: now.toISOString(),
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };
  const { data, error } = await deps.db.from(TABLE).insert(insert).select('*').single();
  if (error || !data) {
    await deps.secrets.remove(secretKey).catch(() => undefined);
    if (refreshSecretKey) await deps.secrets.remove(refreshSecretKey).catch(() => undefined);
    throw new ConnectionError('CONNECTION_STORE_FAILED');
  }
  return mapConnectionRow(data as DbRow);
}

/** Persist refreshed tokens onto an existing connection row. */
export async function updateConnectionTokens(
  deps: RegistryDeps,
  row: ConnectionRow,
  tokens: ProviderTokens,
): Promise<ConnectionRow> {
  const now = (deps.now ?? (() => new Date()))();
  await deps.secrets.put(
    row.secretKey,
    tokens.accessToken,
    `Connected account token: ${row.provider} for user ${row.userId}`,
  );
  let refreshSecretKey = row.refreshSecretKey;
  if (tokens.refreshToken) {
    refreshSecretKey = refreshSecretKey ?? deriveConnectionSecretKey(row.provider, row.id, 'refresh');
    await deps.secrets.put(
      refreshSecretKey,
      tokens.refreshToken,
      `Connected account refresh token: ${row.provider} for user ${row.userId}`,
    );
  }
  const patch = {
    scopes: tokens.scopes.length ? tokens.scopes : row.scopes,
    token_expires_at: expiresAtFrom(tokens, now),
    refresh_secret_key: refreshSecretKey,
    status: 'connected' as const,
    updated_at: now.toISOString(),
  };
  const { error } = await deps.db.from(TABLE).update(patch).eq('id', row.id).eq('user_id', row.userId);
  if (error) throw new ConnectionError('CONNECTION_STORE_FAILED');
  return {
    ...row,
    scopes: patch.scopes,
    status: patch.status,
    tokenExpiresAt: patch.token_expires_at,
    refreshSecretKey,
    updatedAt: patch.updated_at,
  };
}

export async function markConnectionUsed(deps: RegistryDeps, row: ConnectionRow): Promise<void> {
  const now = (deps.now ?? (() => new Date()))();
  const { error } = await deps.db
    .from(TABLE)
    .update({ last_used_at: now.toISOString(), updated_at: now.toISOString() })
    .eq('id', row.id)
    .eq('user_id', row.userId);
  if (error) throw new ConnectionError('CONNECTION_STORE_FAILED');
}
