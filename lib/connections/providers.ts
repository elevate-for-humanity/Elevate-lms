/**
 * Connected-account provider definitions.
 *
 * Each provider is a plain OAuth 2.0 web flow against the provider's
 * public developer platform — no partnership, no private API. Adding a
 * provider means adding one definition here plus its identity resolver
 * in oauth.ts; the registry, routes and credential helper are generic.
 *
 * Client credentials are the PLATFORM's OAuth app credentials (apps
 * registered by Elevate per provider, exactly like the platform's own
 * QuickBooks app). They are read through lib/secrets (platform_secrets
 * scope 'runtime', env fallback) — never hardcoded, never per-user.
 *
 * A provider OAuth app carries exactly ONE registered callback URL, and
 * the platform runs two connect surfaces with different callbacks, so
 * each provider has two registered apps and two credential pairs:
 *   - the platform pair (clientIdKey / clientSecretKey), whose apps
 *     register the Dev Studio callback
 *       https://admin.elevateforhumanity.org/api/admin/dev-studio/connections/<provider>/callback
 *   - the customer pair (customerClientIdKey / customerClientSecretKey),
 *     whose apps register the customer Invicta callback
 *       https://www.elevateforhumanity.org/api/apps/invicta/connections/<provider>/callback
 * The surface is selected by callback path (lib/connections/redirect);
 * the Admin flows never read the customer keys and the customer flows
 * prefer the customer keys (see lib/connections/oauth).
 */

import type { ConnectionProvider } from './types';

export interface ProviderDefinition {
  id: ConnectionProvider;
  displayName: string;
  /** One-line, honest description for the integrations surface. */
  blurb: string;
  authorizeUrl: string;
  tokenUrl: string;
  /**
   * Scopes requested at authorize time. Empty means the provider takes
   * permissions from the registered app's own configuration and no
   * scope parameter is sent (Supabase's model).
   */
  defaultScopes: string[];
  /** platform_secrets / env key names for the platform's OAuth app. */
  clientIdKey: string;
  clientSecretKey: string;
  /** platform_secrets / env key names for the customer-surface OAuth app. */
  customerClientIdKey: string;
  customerClientSecretKey: string;
}

export const CONNECTION_STATE_SECRET_KEY = 'CONNECTIONS_STATE_SECRET';

export const PROVIDERS: Record<ConnectionProvider, ProviderDefinition> = {
  github: {
    id: 'github',
    displayName: 'GitHub',
    blurb:
      'Connect your GitHub account so PARIS can work in your repositories — read code, open branches and pull requests as you.',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    // `repo` covers private-repository work on the user's behalf;
    // `read:user` resolves the account identity at connect time.
    // Works for an OAuth App or for a GitHub App's OAuth client —
    // both use these endpoints for user authorization.
    defaultScopes: ['repo', 'read:user'],
    clientIdKey: 'GITHUB_OAUTH_CLIENT_ID',
    clientSecretKey: 'GITHUB_OAUTH_CLIENT_SECRET',
    customerClientIdKey: 'INVICTA_GITHUB_OAUTH_CLIENT_ID',
    customerClientSecretKey: 'INVICTA_GITHUB_OAUTH_CLIENT_SECRET',
  },
  supabase: {
    id: 'supabase',
    displayName: 'Supabase',
    blurb:
      'Connect your Supabase account so the studio can inspect and manage your projects, schemas and migrations as you.',
    authorizeUrl: 'https://api.supabase.com/v1/oauth/authorize',
    tokenUrl: 'https://api.supabase.com/v1/oauth/token',
    // Supabase OAuth apps carry their permissions in the app
    // registration (Supabase dashboard → organization → OAuth apps);
    // the authorize endpoint takes no scope parameter.
    defaultScopes: [],
    clientIdKey: 'SUPABASE_OAUTH_CLIENT_ID',
    clientSecretKey: 'SUPABASE_OAUTH_CLIENT_SECRET',
    customerClientIdKey: 'INVICTA_SUPABASE_OAUTH_CLIENT_ID',
    customerClientSecretKey: 'INVICTA_SUPABASE_OAUTH_CLIENT_SECRET',
  },
};

export function isConnectionProvider(value: unknown): value is ConnectionProvider {
  return value === 'github' || value === 'supabase';
}

export function providerDefinition(provider: ConnectionProvider): ProviderDefinition {
  return PROVIDERS[provider];
}
