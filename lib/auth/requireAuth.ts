import type { User } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser, type VerifiedSessionStatus } from '@/lib/auth/resolve-session';

export type RequireAuthStatus =
  | VerifiedSessionStatus
  | 'account_disabled'
  | 'profile_unavailable';

export type RequireAuthResult = {
  user: User | null;
  error: Error | null;
  /**
   * Why the request is or is not authenticated, so API routes can answer
   * with the right status code instead of collapsing every failure into
   * a 401: account_disabled → 403, verification_unavailable /
   * profile_unavailable → 503, anonymous / session_expired → 401.
   */
  status: RequireAuthStatus;
};

/**
 * Resolve the current Supabase user for request/server handlers.
 * The request argument is accepted for compatibility; auth is cookie-bound.
 *
 * Session verification goes through the shared resolver
 * (lib/auth/resolve-session), so an expired access token with a valid
 * refresh token authenticates instead of collapsing to `user: null`.
 */
export async function requireAuth(_request?: Request): Promise<RequireAuthResult> {
  try {
    const supabase = await createClient();
    const session = await getVerifiedUser(supabase);
    if (session.status !== 'authenticated' || !session.user) {
      return {
        user: null,
        error:
          session.status === 'verification_unavailable'
            ? new Error('AUTH_VERIFICATION_UNAVAILABLE')
            : session.error
              ? new Error(session.error.message)
              : null,
        status: session.status,
      };
    }
    const user = session.user;
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('is_active, suspended')
      .eq('id', user.id)
      .maybeSingle();
    if (profileError) {
      return { user: null, error: new Error('PROFILE_LOOKUP_UNAVAILABLE'), status: 'profile_unavailable' };
    }
    if (profile?.is_active === false || profile?.suspended === true) {
      return { user: null, error: new Error('ACCOUNT_DISABLED'), status: 'account_disabled' };
    }
    return { user, error: null, status: 'authenticated' };
  } catch (error) {
    return {
      user: null,
      error: error instanceof Error ? error : new Error(String(error)),
      status: 'verification_unavailable',
    };
  }
}
