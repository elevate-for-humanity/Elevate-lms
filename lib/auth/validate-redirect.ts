import { enrollmentCheckoutReturn } from '@/lib/enrollment/payment-setup-target';
import { learnerOnboardingReturn } from '@/lib/routing/learner-onboarding-bridge';
import { isLmsCoursePath, isLmsWorkbookPath, LEGACY_LMS_ORIGIN } from '@/lib/routing/lms-host';
import { isExactPlayPostLoginReturn } from '@/lib/invicta/play-distribution';
import { siteUrls } from '@/lib/utils/site-urls';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import type { ReadonlyURLSearchParams } from 'next/navigation';

/**
 * Validate a redirect URL parameter to prevent open-redirect attacks.
 * Allows:
 *   - Same-origin paths (start with /)
 *   - Trusted cross-origin URLs on elevateforhumanity.org subdomains
 *
 * Returns the validated URL/path or the fallback if invalid.
 */

/**
 * Read and extract the redirect URL from search params.
 * Supports both 'redirect' and legacy 'next' params.
 */
export function readRedirectParam(
  searchParams: ReadonlyURLSearchParams | URLSearchParams | null,
): string | null {
  if (!searchParams) return null;

  // Support both 'redirect' and legacy 'next' param names
  const redirect = searchParams.get('redirect') ?? searchParams.get('next');
  if (redirect && typeof redirect === 'string') return redirect;

  return null;
}

const TRUSTED_HOSTS = [
  PLATFORM_DEFAULTS.canonicalDomain,
  'www.elevateforhumanity.org',
  'admin.elevateforhumanity.org',
  new URL(LEGACY_LMS_ORIGIN).host,
  'store.elevateforhumanity.org',
];

/**
 * Join a pathname and a search string into a return path.
 * Normalises missing leading slashes.
 */
export function buildReturnPath(pathname: string, search: string = ''): string {
  const normalised = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return `${normalised}${search}`;
}

/**
 * Build a login URL with an encoded redirect parameter.
 */
export function buildLoginUrl(origin: string, redirect: string): URL {
  const url = new URL('/login', origin);
  url.searchParams.set('redirect', redirect);
  return url;
}

/**
 * Resolve a redirect target to an absolute URL.
 * Relative paths are resolved against the provided origin.
 * Already-absolute URLs are returned as-is.
 */
export function resolveRedirectLocation(target: string, origin: string): URL {
  if (target.startsWith('http://') || target.startsWith('https://')) {
    return new URL(target);
  }
  return new URL(target, origin);
}

export function validateRedirect(url: string | null | undefined, fallback: string = '/'): string {
  if (!url || typeof url !== 'string') return fallback;

  const trimmed = url.trim();

  // Only the dedicated Play routes are shared return destinations; no query,
  // fragments, credentials, cross-origin paths or commerce paths.
  try { if (isExactPlayPostLoginReturn(new URL(trimmed),siteUrls.site)) return trimmed; } catch { /* normal path validation below */ }

  // Enrollment is owned by Marketing, including in isolated QA. Normalize
  // only that exact path and strip identity fields before either login path.
  const checkoutReturn = enrollmentCheckoutReturn(trimmed, siteUrls.site);
  if (checkoutReturn) return checkoutReturn;

  // The configured Marketing checklist also works across isolated local app ports.
  const learnerReturn = learnerOnboardingReturn(trimmed, siteUrls.site, siteUrls.lms);
  if (/^https?:\/\//.test(trimmed) && learnerReturn) return learnerReturn;

  // Allow trusted cross-origin redirects (e.g. admin domain after LMS login)
  if (trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      // Normalize supported learner content returns from either LMS host.
      if (
        (parsed.origin === siteUrls.lms || parsed.origin === LEGACY_LMS_ORIGIN) &&
        (isLmsWorkbookPath(parsed.pathname) || isLmsCoursePath(parsed.pathname))
      ) {
        if (parsed.username || parsed.password) return fallback;
        return `${siteUrls.lms}${parsed.pathname}${parsed.search}${parsed.hash}`;
      }
      if (TRUSTED_HOSTS.includes(parsed.host)) return trimmed;
    } catch {
      // invalid URL — fall through to path checks
    }
    return fallback;
  }

  // Must start with exactly one /
  if (!trimmed.startsWith('/')) return fallback;

  // Block protocol-relative URLs (//evil.com) and embedded schemes
  if (trimmed.startsWith('//')) return fallback;
  if (/[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return fallback;

  // Block encoded variants of the above
  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return fallback;
  }
  if (decoded.startsWith('//')) return fallback;
  if (/[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded)) return fallback;

  // Block backslash (some browsers treat \ as /)
  if (trimmed.includes('\\')) return fallback;

  return trimmed;
}
