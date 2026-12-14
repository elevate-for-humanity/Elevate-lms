import { isInternalOrigin, isWildcardBindOrigin } from './internal-origin';

export const LEGACY_LMS_ORIGIN = 'https://app.elevateforhumanity.org';

export const CANONICAL_LMS_ORIGIN = 'https://lms.elevateforhumanity.org';

/** Keep deployed LMS navigation on its current owner while allowing custom environments. */
export function resolveLmsHost(lmsUrl?: string, legacyAppUrl?: string): string {
  // The two slots get different strictness, because they fail differently:
  // - The primary LMS URL is the operator's explicit, current setting. It is
  //   rejected only when it carries the F-13 defect signature itself — the
  //   wildcard bind address (0.0.0.0 / ::) — which is never a deliberate,
  //   browser-reachable configuration. An explicit localhost origin is a
  //   deliberate development/preview setting and stays honored.
  // - The legacy APP URL is a stale compatibility value; production runtimes
  //   have historically polluted it with internal bind addresses, so ANY
  //   internal origin (localhost, 127.0.0.1, 0.0.0.0) is rejected there.
  const primary = lmsUrl?.trim().replace(/\/+$/, '');
  const legacy = legacyAppUrl?.trim().replace(/\/+$/, '');
  const candidate =
    (primary && !isWildcardBindOrigin(primary) ? primary : undefined) ||
    (legacy && !isInternalOrigin(legacy) ? legacy : undefined);
  const host = candidate || CANONICAL_LMS_ORIGIN;
  return host === LEGACY_LMS_ORIGIN ? CANONICAL_LMS_ORIGIN : host;
}

export function isLmsCoursePath(pathname: string): boolean {
  return /^\/lms\/courses(?:\/|$)/.test(pathname);
}

export function isLmsWorkbookPath(pathname: string): boolean {
  return /^\/workbooks(?:\/[a-z0-9_-]+)?\/?$/.test(pathname);
}

/** A legacy login may own a workbook draft or course preview cookie. The
 * middleware handles ordinary course links on their canonical host before login. */
export function preserveLegacyContentOrigin(destination: string, origin: string, canonicalOrigin: string): string {
  const url = new URL(destination, canonicalOrigin);
  if (origin !== LEGACY_LMS_ORIGIN || url.origin !== canonicalOrigin || (!isLmsWorkbookPath(url.pathname) && !isLmsCoursePath(url.pathname))) return destination;
  return new URL(url.pathname + url.search + url.hash, LEGACY_LMS_ORIGIN).toString();
}
