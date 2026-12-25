/**
 * The agent-side credential helper — how PARIS / ELLIE / LIZZY / ZORA
 * obtain a short-lived credential for a USER's connected account.
 *
 * Modeled on lib/devstudio/github-app-token.ts (the platform's own
 * GitHub App minter): server-only, fail-closed, the token is returned
 * to the caller in memory and is never persisted by this module, never
 * logged, and never written anywhere but the vault it came from.
 *
 * Denial contract (all fail closed, no credential is returned):
 *  - no connection for the user+provider      → CONNECTION_NOT_FOUND
 *  - the latest connection was revoked        → CONNECTION_REVOKED
 *  - the vault entry is missing/unreadable    → CONNECTION_SECRET_MISSING
 *  - token expired and cannot be refreshed    → CONNECTION_TOKEN_EXPIRED
 * A successful call stamps last_used_at on the registry row so the
 * integrations surface can show when a connection was last exercised.
 */

import { providerDefinition } from './providers';
import {
  findConnection,
  findLatestConnectionAnyStatus,
  markConnectionUsed,
  readConnectionToken,
  updateConnectionTokens,
  type RegistryDeps,
} from './registry';
import { getProviderClientConfigForSurface, refreshTokens, type ConnectionFetch, type SecretGetter } from './oauth';
import { ConnectionError, type ConnectionProvider } from './types';

export interface AgentCredentialDeps extends RegistryDeps {
  /** Reads platform-level config (OAuth client credentials) for refresh. */
  getSecretValue: SecretGetter;
  fetchFn?: ConnectionFetch;
}

export interface ConnectionCredential {
  provider: ConnectionProvider;
  /** The user's access token. In-memory only; callers must not persist or log it. */
  token: string;
  scopes: string[];
  externalAccountId: string;
  externalAccountLogin: string | null;
  expiresAt: string | null;
}

const EXPIRY_SKEW_MS = 30_000;

export async function getConnectionCredential(
  deps: AgentCredentialDeps,
  input: { userId: string; provider: ConnectionProvider; externalAccountId?: string },
): Promise<ConnectionCredential> {
  let row = await findConnection(deps, input);
  if (!row) {
    const latest = await findLatestConnectionAnyStatus(deps, input);
    if (latest?.status === 'revoked') throw new ConnectionError('CONNECTION_REVOKED');
    throw new ConnectionError('CONNECTION_NOT_FOUND');
  }

  let token = await readConnectionToken(deps, row);
  if (!token) throw new ConnectionError('CONNECTION_SECRET_MISSING');

  const now = (deps.now ?? (() => new Date()))();
  const expired = row.tokenExpiresAt
    ? Date.parse(row.tokenExpiresAt) <= now.getTime() + EXPIRY_SKEW_MS
    : false;

  if (expired) {
    if (!row.refreshSecretKey) throw new ConnectionError('CONNECTION_TOKEN_EXPIRED');
    const refreshToken = await deps.secrets.get(row.refreshSecretKey);
    if (!refreshToken) throw new ConnectionError('CONNECTION_TOKEN_EXPIRED');
    try {
      // Refresh against the app that issued the grant: the surface is
      // recorded on the row at connect time (customer connections were
      // issued by the customer-surface apps, not the platform pair).
      const config = await getProviderClientConfigForSurface(
        row.provider,
        row.metadata?.surface === 'customer' ? 'customer' : 'admin',
        deps.getSecretValue,
      );
      const refreshed = await refreshTokens(
        providerDefinition(row.provider),
        config,
        refreshToken,
        deps.fetchFn ?? fetch,
      );
      row = await updateConnectionTokens(deps, row, refreshed);
      token = refreshed.accessToken;
    } catch {
      throw new ConnectionError('CONNECTION_TOKEN_EXPIRED');
    }
  }

  // Bookkeeping must not deny an otherwise valid credential; a failed
  // stamp is the one write in this path allowed to fail quietly.
  await markConnectionUsed(deps, row).catch(() => undefined);

  return {
    provider: row.provider,
    token,
    scopes: row.scopes,
    externalAccountId: row.externalAccountId,
    externalAccountLogin: row.externalAccountLogin,
    expiresAt: row.tokenExpiresAt,
  };
}

/**
 * PARIS's proof path: the credential for the user's connected GitHub,
 * or a typed ConnectionError explaining exactly why there is none.
 */
export async function getGitHubConnectionCredential(
  deps: AgentCredentialDeps,
  userId: string,
): Promise<ConnectionCredential> {
  return getConnectionCredential(deps, { userId, provider: 'github' });
}
