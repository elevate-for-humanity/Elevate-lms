export const LEGACY_LMS_ORIGIN = 'https://app.elevateforhumanity.org';

/** Keep deployed LMS navigation on its current owner while allowing custom environments. */
export function resolveLmsHost(lmsUrl?: string, legacyAppUrl?: string): string {
  const host = (lmsUrl?.trim() || legacyAppUrl?.trim() || 'https://lms.elevateforhumanity.org')
    .replace(/\/+$/, '');
  return host === LEGACY_LMS_ORIGIN
    ? 'https://lms.elevateforhumanity.org'
    : host;
}

export function isLmsCoursePath(pathname: string): boolean {
  return /^\/lms\/courses(?:\/|$)/.test(pathname);
}

export function isLmsWorkbookPath(pathname: string): boolean {
  return /^\/workbooks(?:\/[a-z0-9_-]+)?\/?$/.test(pathname);
}

/** Keep browser-only workbook drafts available on the origin that holds them. */
export function preserveLegacyWorkbookOrigin(destination: string, origin: string, canonicalOrigin: string): string {
  const url = new URL(destination, canonicalOrigin);
  if (origin !== LEGACY_LMS_ORIGIN || url.origin !== canonicalOrigin || !isLmsWorkbookPath(url.pathname)) return destination;
  return new URL(url.pathname + url.search + url.hash, LEGACY_LMS_ORIGIN).toString();
}
