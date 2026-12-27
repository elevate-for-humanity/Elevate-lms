/**
 * Internal bind origins must never reach a browser or a payment provider.
 *
 * Every Elevate app runs behind the Cloud Run / proxy hop under a custom
 * server bound to 0.0.0.0:3000, so request-derived origins
 * (`request.url`, `request.nextUrl.origin`) carry the container's internal
 * bind address in production. Any absolute URL built from them strands the
 * user on an unreachable address. These helpers are the single place that
 * recognizes an internal origin so derivations can reject it.
 */

const INTERNAL_HOSTNAMES = new Set(['0.0.0.0', '127.0.0.1', '::1', 'localhost']);

export function isInternalHostname(hostname: string): boolean {
  return INTERNAL_HOSTNAMES.has(hostname.trim().toLowerCase());
}

/** True when `value` parses as a URL whose host is an internal bind address. */
export function isInternalOrigin(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    return isInternalHostname(new URL(value).hostname);
  } catch {
    return false;
  }
}

/**
 * True when `value` is the container's wildcard bind address (0.0.0.0 or ::).
 * This is the F-13 defect signature: the address the server binds to, which
 * is never a deliberately configured, browser-reachable origin.
 */
export function isWildcardBindOrigin(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const hostname = new URL(value).hostname.trim().toLowerCase();
    return hostname === '0.0.0.0' || hostname === '::' || hostname === '[::]';
  } catch {
    return false;
  }
}

/**
 * Return `value` when it is a usable public origin, otherwise `fallback`.
 * Rejects empty, unparseable, and internal bind origins.
 */
export function sanitizePublicOrigin(
  value: string | null | undefined,
  fallback: string,
): string {
  const candidate = value?.trim().replace(/\/+$/, '');
  if (!candidate || isInternalOrigin(candidate)) return fallback;
  try {
    return new URL(candidate).origin;
  } catch {
    return fallback;
  }
}

/** An explicitly configured loopback service is reachable in isolated Next dev
 * runs. Never infer this exception from a request or forwarded host, and never
 * allow a wildcard bind address or a production runtime to use it. */
export function configuredServiceOrigin(value: string | null | undefined, fallback: string): string {
  // The production E2E harness intentionally serves a production build on
  // loopback ports. Keep those explicitly pinned origins intact so cross-app
  // redirects stay inside the isolated browser environment instead of falling
  // back to public production hosts.
  const allowLoopback =
    process.env.NODE_ENV === 'development' || process.env.ELEVATE_PLAYWRIGHT_DEV === '1' ||
    process.env.NEXT_PUBLIC_ELEVATE_PLAYWRIGHT_DEV === '1' ||
    process.env.NEXT_PUBLIC_ISOLATED_QA_ORIGINS === '1';
  if (allowLoopback && value) {
    try {
      const url = new URL(value);
      if (['http:', 'https:'].includes(url.protocol) &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
          !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) {
        return url.origin;
      }
    } catch { /* Invalid configuration uses the public fallback. */ }
  }
  return sanitizePublicOrigin(value, fallback);
}
