import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

/**
 * Asserts an authenticated session exists.
 * Throws — never returns null or a degraded state.
 *
 * Usage in route handlers:
 *   const { user, supabase } = await requireUser();
 *
 * Usage in server actions:
 *   const { user } = await requireUser();
 */
export async function requireUser() {
  const supabase = await createClient();
  // Shared session resolution: an expired access token with a valid
  // refresh token authenticates instead of throwing, and a temporary
  // verification failure throws its own distinguishable error so
  // callers can answer 503 instead of treating it as a sign-out.
  const session = await getVerifiedUser(supabase);

  if (session.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  if (session.status !== 'authenticated' || !session.user) {
    if (session.error) throw new Error(`AUTH_FAILED: ${session.error.message}`);
    throw new Error('UNAUTHENTICATED');
  }

  return { user: session.user, supabase };
}
