import type { SupabaseClient } from '@/lib/supabase';
import { logger } from '@/lib/logger';
import { siteUrls } from '@/lib/utils/site-urls';

/** Reusable portal links must never point to a one-time auth callback. */
export function enrollmentDashboardUrl(destination?: string): string {
  try {
    const candidate = new URL(destination || '/lms/dashboard', siteUrls.app);
    const trustedOrigins = [new URL(siteUrls.app).origin, new URL(siteUrls.site).origin];
    const destinations = ['/lms', '/lms/dashboard', '/onboarding/learner', '/apprentice'];
    if (trustedOrigins.includes(candidate.origin) && destinations.includes(candidate.pathname)) {
      return new URL(candidate.pathname, siteUrls.app).toString();
    }
  } catch { /* Fall back to the permanent learner dashboard. */ }
  return new URL('/lms/dashboard', siteUrls.app).toString();
}

/**
 * Enrollment-created accounts need the same cookie-backed, scanner-safe
 * recovery handoff as forgot-password. Supabase action_link redirects carry
 * fragments that an OAuth server callback cannot read.
 */
export async function generateEnrollmentPasswordSetupLink(
  db: SupabaseClient,
  email: string,
): Promise<string> {
  const fallback = new URL('/reset-password', siteUrls.app).toString();
  try {
    const { data, error } = await db.auth.admin.generateLink({
      type: 'recovery',
      email: email.trim().toLowerCase(),
    });
    const token = data?.properties?.hashed_token;
    if (error || !token) {
      logger.warn('[enrollment-account-link] Recovery link unavailable; use password reset', {
        error: error?.message ?? 'No hashed recovery token returned',
      });
      return fallback;
    }
    const url = new URL('/api/auth/recovery-callback', siteUrls.app);
    url.searchParams.set('token_hash', token);
    url.searchParams.set('type', 'recovery');
    url.searchParams.set('next', '/reset-password?mode=recovery');
    return url.toString();
  } catch {
    // Never log the credential-bearing response or send an unusable login link
    // to a new account whose randomly generated password is unknown to them.
    logger.warn('[enrollment-account-link] Recovery link unavailable; use password reset');
    return fallback;
  }
}
