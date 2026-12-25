import 'server-only';

/**
 * Production wiring for connected accounts: binds the pure registry /
 * OAuth / credential modules to the platform's real stores (Supabase
 * service role + platform_secrets vault) and to lib/secrets for the
 * platform-level OAuth client configuration. Routes and the
 * integrations page call only this module.
 */

import { getAdminClient } from '@/lib/supabase/admin';
import { getSecret } from '@/lib/secrets';
import type { AgentCredentialDeps } from './agent-credentials';
import { getConnectionCredential } from './agent-credentials';
import {
  buildAuthorizeUrl,
  exchangeCode,
  getProviderClientConfigForSurface,
  isProviderConfiguredForSurface,
  resolveIdentity,
  revokeProviderGrant,
} from './oauth';
import { CONNECTION_STATE_SECRET_KEY, PROVIDERS, providerDefinition } from './providers';
import { connectionRedirectUri, connectionSurface, type ConnectionSurface } from './redirect';
import {
  createConnection,
  getConnectionById,
  listConnections,
  readConnectionToken,
  revokeConnection,
  type RegistryDeps,
} from './registry';
import { createPlatformSecretStore } from './secret-store';
import { createConnectionState, verifyConnectionState } from './state';
import {
  ConnectionError,
  toPublicStatus,
  type ConnectionProvider,
  type ConnectionPublicStatus,
} from './types';

export { connectionCallbackPath, connectionRedirectUri, connectionSurface } from './redirect';
export type { ConnectionSurface } from './redirect';

async function buildDeps(): Promise<RegistryDeps & AgentCredentialDeps> {
  const db = await getAdminClient();
  if (!db) throw new ConnectionError('CONNECTION_STORE_UNAVAILABLE');
  return {
    db,
    secrets: createPlatformSecretStore(db),
    getSecretValue: (key: string) => getSecret(key),
  };
}

export interface ProviderConnectionSurface {
  provider: ConnectionProvider;
  displayName: string;
  blurb: string;
  /** True when the platform's OAuth app credentials for this provider exist. */
  platformConfigured: boolean;
  /** The signed-in user's live connection, when one exists. */
  connection: ConnectionPublicStatus | null;
}

export async function listConnectionSurface(
  userId: string,
  surface: ConnectionSurface = 'admin',
): Promise<ProviderConnectionSurface[]> {
  const deps = await buildDeps();
  const rows = await listConnections(deps, userId);
  const entries: ProviderConnectionSurface[] = [];
  for (const def of Object.values(PROVIDERS)) {
    // platformConfigured reflects the pair that owns THIS surface: the
    // customer surface is configured only by the customer pair, never by
    // the platform (Admin) pair whose apps carry the Admin callback.
    const platformConfigured = await isProviderConfiguredForSurface(def.id, surface, (key) =>
      getSecret(key),
    );
    const live = rows.find((row) => row.provider === def.id && row.status === 'connected') ?? null;
    entries.push({
      provider: def.id,
      displayName: def.displayName,
      blurb: def.blurb,
      platformConfigured,
      connection: live ? toPublicStatus(live) : null,
    });
  }
  return entries;
}

/** Begin a connect flow: returns the provider authorize URL to send the user to. */
export async function startConnection(input: {
  userId: string;
  tenantId: string | null;
  provider: ConnectionProvider;
  callbackPath?: string;
}): Promise<{ authorizeUrl: string }> {
  const def = providerDefinition(input.provider);
  const [stateSecret, config] = await Promise.all([
    getSecret(CONNECTION_STATE_SECRET_KEY),
    getProviderClientConfigForSurface(input.provider, connectionSurface(input.callbackPath), (key) =>
      getSecret(key),
    ),
  ]);
  if (!stateSecret?.trim()) throw new ConnectionError('CONNECTION_NOT_CONFIGURED');
  const state = createConnectionState(stateSecret.trim(), {
    provider: input.provider,
    userId: input.userId,
    tenantId: input.tenantId,
  });
  return {
    authorizeUrl: buildAuthorizeUrl(def, {
      clientId: config.clientId,
      redirectUri: connectionRedirectUri(input.provider, input.callbackPath),
      state,
    }),
  };
}

/** Finish a connect flow from the provider callback. Returns the public status. */
export async function completeConnection(input: {
  provider: ConnectionProvider;
  code: string;
  state: string;
  sessionUserId: string;
  callbackPath?: string;
}): Promise<ConnectionPublicStatus> {
  const stateSecret = await getSecret(CONNECTION_STATE_SECRET_KEY);
  if (!stateSecret?.trim()) throw new ConnectionError('CONNECTION_NOT_CONFIGURED');
  const payload = verifyConnectionState(input.state, stateSecret.trim(), {
    provider: input.provider,
    userId: input.sessionUserId,
  });
  if (!payload) throw new ConnectionError('CONNECTION_STATE_INVALID');

  const def = providerDefinition(input.provider);
  const surface = connectionSurface(input.callbackPath);
  const config = await getProviderClientConfigForSurface(input.provider, surface, (key) =>
    getSecret(key),
  );
  const redirectUri = connectionRedirectUri(input.provider, input.callbackPath);
  const tokens = await exchangeCode(def, config, { code: input.code, redirectUri });
  const identity = await resolveIdentity(input.provider, tokens.accessToken);

  const deps = await buildDeps();
  const row = await createConnection(deps, {
    userId: payload.userId,
    tenantId: payload.tenantId,
    provider: input.provider,
    tokens,
    identity,
    // The issuing surface is recorded so disconnect revokes the grant
    // against the app that actually issued it.
    metadata: { flow: 'oauth-web', surface },
  });
  return toPublicStatus(row);
}

/** Disconnect: provider grant revoked best-effort, vault entries destroyed, row marked revoked. */
export async function disconnectConnection(input: {
  userId: string;
  connectionId: string;
}): Promise<ConnectionPublicStatus> {
  const deps = await buildDeps();
  const row = await getConnectionById(deps, input);
  if (!row) throw new ConnectionError('CONNECTION_NOT_FOUND');
  if (row.status === 'connected') {
    const token = await readConnectionToken(deps, row).catch(() => undefined);
    if (token) {
      const issuingSurface: ConnectionSurface =
        row.metadata?.surface === 'customer' ? 'customer' : 'admin';
      const config = await getProviderClientConfigForSurface(row.provider, issuingSurface, (key) =>
        getSecret(key),
      ).catch(() => null);
      if (config) {
        await revokeProviderGrant(providerDefinition(row.provider), config, token).catch(
          () => false,
        );
      }
    }
  }
  const revoked = await revokeConnection(deps, row);
  return toPublicStatus(revoked);
}

/** Agent entry point bound to the production stores. */
export async function getConnectionCredentialForUser(input: {
  userId: string;
  provider: ConnectionProvider;
  externalAccountId?: string;
}) {
  const deps = await buildDeps();
  return getConnectionCredential(deps, input);
}
