import { ADMIN_ORIGIN_URL } from '@/lib/config/admin-url';
import { PUBLIC_SITE_ORIGIN } from '@/lib/navigation/public-route-registry';
import type { ConnectionProvider } from './types';

/**
 * Canonical OAuth callback routing for connected accounts.
 *
 * OAuth redirect URIs are part of the provider app's registration and
 * must be byte-stable. They therefore come from the platform's public
 * origins, never from the incoming request. In the Google Cloud
 * runtime the request URL is the internal listener address
 * (https://0.0.0.0:3000), so deriving a callback from
 * `request.nextUrl.origin` produces an authorize URL no provider can
 * ever return to. The callback path selects the surface that owns the
 * flow: the customer Invicta routes live on the public marketing
 * origin; the Dev Studio routes live on the Admin origin.
 */
export function connectionCallbackPath(provider: ConnectionProvider, callbackPath?: string): string {
  return callbackPath ?? `/api/admin/dev-studio/connections/${provider}/callback`;
}

/**
 * The surface that owns a connect flow, selected by its callback path —
 * the same signal that selects the callback origin. Each surface has its
 * own registered OAuth app per provider (a provider app carries exactly
 * one callback URL), so the surface also selects which credential pair
 * the flow resolves: the customer Invicta pair for customer paths, the
 * platform pair for everything else (the Dev Studio default).
 */
export type ConnectionSurface = 'customer' | 'admin';

export function connectionSurface(callbackPath?: string): ConnectionSurface {
  return callbackPath?.startsWith('/api/apps/invicta/') ? 'customer' : 'admin';
}

export function connectionCallbackOrigin(callbackPath?: string): string {
  return connectionSurface(callbackPath) === 'customer'
    ? PUBLIC_SITE_ORIGIN
    : ADMIN_ORIGIN_URL;
}

export function connectionRedirectUri(
  provider: ConnectionProvider,
  callbackPath?: string,
): string {
  const path = connectionCallbackPath(provider, callbackPath);
  return `${connectionCallbackOrigin(path)}${path}`;
}

/** Browser return URL on the same canonical origin that owns the callback. */
export function connectionReturnUrl(callbackPath: string | undefined, pathAndQuery: string): string {
  return new URL(pathAndQuery, `${connectionCallbackOrigin(callbackPath)}/`).toString();
}
