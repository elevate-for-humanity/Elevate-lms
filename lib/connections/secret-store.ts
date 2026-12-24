/**
 * Platform-secret backing store for connected accounts.
 *
 * A user_external_connections row never holds a token value — only the
 * platform_secrets key names. This module is the single adapter between
 * the registry and the platform vault:
 *
 *  - put()    -> rpc set_platform_secret (encrypts into Supabase Vault and
 *                records the platform_secrets row, keyed by name)
 *  - get()    -> rpc get_platform_secret (the restricted decrypt function;
 *                the only sanctioned read of value_enc)
 *  - remove() -> rpc delete_platform_secret (destroys the vault entry and
 *                the platform_secrets row together)
 *
 * All three functions are service-role only at the database layer, and the
 * store is constructed with the admin client (see service.ts buildDeps).
 * Keys must match ^[A-Z][A-Z0-9_]{1,127}$ — enforced by set_platform_secret
 * itself and by the registry before any call reaches here.
 */

import { ConnectionError } from './types';

/** Minimal rpc surface of the admin Supabase client this store uses. */
export interface SecretStoreDb {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}

export interface ConnectionSecretStore {
  /** Store (or replace) the secret value under key. */
  put(key: string, value: string, description?: string): Promise<void>;
  /** Read the secret value for key; undefined when absent. */
  get(key: string): Promise<string | undefined>;
  /** Destroy the secret stored under key. Missing keys are not an error. */
  remove(key: string): Promise<void>;
}

export function createPlatformSecretStore(db: SecretStoreDb): ConnectionSecretStore {
  return {
    async put(key, value, description) {
      const { error } = await db.rpc('set_platform_secret', {
        p_key: key,
        p_value: value,
        p_description: description ?? null,
        p_category: 'integrations',
      });
      if (error) {
        throw new ConnectionError(
          'CONNECTION_SECRET_WRITE_FAILED',
          `Could not store connection secret ${key}: ${error.message ?? 'unknown error'}`,
        );
      }
    },

    async get(key) {
      const { data, error } = await db.rpc('get_platform_secret', { p_key: key });
      if (error) {
        throw new ConnectionError(
          'CONNECTION_SECRET_READ_FAILED',
          `Could not read connection secret ${key}: ${error.message ?? 'unknown error'}`,
        );
      }
      return typeof data === 'string' && data.length > 0 ? data : undefined;
    },

    async remove(key) {
      const { error } = await db.rpc('delete_platform_secret', { p_key: key });
      if (error) {
        throw new ConnectionError(
          'CONNECTION_SECRET_DELETE_FAILED',
          `Could not delete connection secret ${key}: ${error.message ?? 'unknown error'}`,
        );
      }
    },
  };
}
