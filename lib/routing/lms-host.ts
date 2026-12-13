import { isInternalOrigin } from './internal-origin.ts';

export const LEGACY_LMS_ORIGIN = 'https://app.elevateforhumanity.org';

export const CANONICAL_LMS_ORIGIN = 'https://lms.elevateforhumanity.org';

/** Keep deployed LMS navigation on its current owner while allowing custom environments. */
export function resolveLmsHost(lmsUrl?: string, legacyAppUrl?: string): string {
  // An internal bind origin (0.0.0.0 / localhost) configured by mistake must
  // never become the LMS origin: every redirect derived from it strands the
  // learner on an unreachable address. Reject it and use the canonical host.
  const candidate = [lmsUrl, legacyAppUrl]
    .map((value) => value?.trim().replace(/\/+$/, ''))
    .find((value) => value && !isInternalOrigin(value));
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
