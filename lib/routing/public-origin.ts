/**
 * The one derivation for a public origin from an incoming request.
 *
 * Why this exists: every app is served by a custom Next server bound to
 * 0.0.0.0:3000 behind the Cloud Run / proxy hop, so `request.url` and
 * `request.nextUrl.origin` carry the internal bind origin
 * (https://0.0.0.0:3000) in production. Building a browser redirect, an
 * OAuth callback target, or a payment-provider return/cancel URL from
 * them strands the user on an unreachable address — this produced both
 * the store PayPal cancel return to 0.0.0.0:3000/store/cart and the
 * sign-out redirect to 0.0.0.0:3000/.
 *
 * Derivation order (mirrors the allowlist pattern first proven in the
 * marketing contact route and the admin Meta OAuth routes):
 *   1. `x-forwarded-host`, only when it is the canonical domain or one of
 *      its subdomains (never trust an arbitrary forwarded host);
 *   2. the request's own origin, when it is not an internal bind origin;
 *   3. the caller's canonical production origin for the app
 *      (siteUrls.site / siteUrls.app / siteUrls.admin / store origin).
 *
 * Every user-facing redirect or provider URL that needs an absolute
 * origin must come through here — never from `request.url` directly.
 */

import { isInternalOrigin, configuredServiceOrigin } from './internal-origin';

function canonicalDomain(): string {
  const normalized = String(process.env.NEXT_PUBLIC_CANONICAL_DOMAIN || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '');
  const [hostname = ''] = normalized.split('/');
  const domain = hostname.replace(/\.$/, '').replace(/^www\./, '');
  return domain || 'elevateforhumanity.org';
}

export function getPublicOrigin(request: Request, canonicalOrigin: string): string {
  const fallback = configuredServiceOrigin(
    canonicalOrigin,
    'https://www.elevateforhumanity.org',
  );

  const domain = canonicalDomain();
  const forwardedHost = request.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  if (forwardedHost && (forwardedHost === domain || forwardedHost.endsWith(`.${domain}`))) {
    const proto =
      request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
    return `${proto}://${forwardedHost}`;
  }

  try {
    const origin = new URL(request.url).origin;
    if (!isInternalOrigin(origin)) return origin;
  } catch {
    // Fall through to the canonical origin.
  }

  return fallback;
}

/** Absolute public URL for `path` on the request's public origin. */
export function publicUrl(request: Request, path: string, canonicalOrigin: string): URL {
  return new URL(path, getPublicOrigin(request, canonicalOrigin));
}
