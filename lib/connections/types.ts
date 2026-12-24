/**
 * Connected accounts — shared types.
 *
 * A "connection" is one user's grant to one external provider account
 * (their GitHub, their Supabase). The registry row lives in
 * public.user_external_connections; the token itself lives ONLY in the
 * platform vault under the platform_secrets key named by `secretKey`.
 * Nothing in this module ever holds a token in a type that gets
 * serialized to a client or written to the registry table.
 */

export const CONNECTION_PROVIDERS = ['github', 'supabase'] as const;

export type ConnectionProvider = (typeof CONNECTION_PROVIDERS)[number];

export type ConnectionStatus = 'connected' | 'revoked' | 'error';

export interface ConnectionRow {
  id: string;
  userId: string;
  tenantId: string | null;
  provider: ConnectionProvider;
  externalAccountId: string;
  externalAccountLogin: string | null;
  externalAccountName: string | null;
  scopes: string[];
  status: ConnectionStatus;
  /** platform_secrets key NAME for the access token. Never a value. */
  secretKey: string;
  /** platform_secrets key NAME for the refresh token, when issued. */
  refreshSecretKey: string | null;
  tokenExpiresAt: string | null;
  metadata: Record<string, unknown>;
  connectedAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * The only connection shape allowed across the API/client boundary:
 * no secret key names, no token material, nothing an agent credential
 * could be derived from.
 */
export interface ConnectionPublicStatus {
  id: string;
  provider: ConnectionProvider;
  status: ConnectionStatus;
  externalAccountId: string;
  externalAccountLogin: string | null;
  externalAccountName: string | null;
  scopes: string[];
  connectedAt: string;
  lastUsedAt: string | null;
  tokenExpiresAt: string | null;
}

export function toPublicStatus(row: ConnectionRow): ConnectionPublicStatus {
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    externalAccountId: row.externalAccountId,
    externalAccountLogin: row.externalAccountLogin,
    externalAccountName: row.externalAccountName,
    scopes: [...row.scopes],
    connectedAt: row.connectedAt,
    lastUsedAt: row.lastUsedAt,
    tokenExpiresAt: row.tokenExpiresAt,
  };
}

/** Tokens as returned by a provider's token endpoint. Server-side only. */
export interface ProviderTokens {
  accessToken: string;
  refreshToken: string | null;
  /** Seconds from issuance, when the provider reports it. */
  expiresIn: number | null;
  /** Granted scopes, when the provider reports them. */
  scopes: string[];
  tokenType: string | null;
}

/** The external account identity a provider vouches for. */
export interface ExternalIdentity {
  accountId: string;
  login: string | null;
  name: string | null;
}

export class ConnectionError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'ConnectionError';
    this.code = code;
  }
}
