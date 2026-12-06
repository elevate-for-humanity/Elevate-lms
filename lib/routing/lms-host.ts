export const LEGACY_LMS_ORIGIN = 'https://app.elevateforhumanity.org';

/** Keep deployed LMS navigation on its current owner while allowing custom environments. */
export function resolveLmsHost(lmsUrl?: string, legacyAppUrl?: string): string {
  const host = (lmsUrl?.trim() || legacyAppUrl?.trim() || 'https://lms.elevateforhumanity.org')
    .replace(/\/+$/, '');
  return host === LEGACY_LMS_ORIGIN
    ? 'https://lms.elevateforhumanity.org'
    : host;
}
