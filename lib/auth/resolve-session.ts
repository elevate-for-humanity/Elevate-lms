/**
 * Shared server-side session resolution for the LMS and learning APIs.
 *
 * Why this exists: every server Supabase client is built with
 * @supabase/ssr's createServerClient, which hard-codes
 * `autoRefreshToken: false`, and the pinned auth-js only refreshes an
 * expired stored session when that flag is on. A bare `auth.getUser()`
 * therefore answers an expired access token with Supabase's 401 even when
 * the refresh token in the same cookie is still valid — which bounced
 * enrolled students to /login and failed their learning API calls roughly
 * one token lifetime after sign-in. An *explicit* `auth.refreshSession()`
 * is not gated by `autoRefreshToken`, so the recovery lives here, once,
 * in the shared layer instead of in individual routes.
 *
 * `getVerifiedUser(supabase)` classifies the request's session into
 * exactly one bucket so callers stop collapsing distinct failures into a
 * flat 401:
 *
 * - `authenticated` — a user was verified (possibly after one refresh).
 * - `anonymous` — no stored session at all. A legitimate sign-in demand.
 * - `session_expired` — a session existed but its access token was
 *   rejected and the refresh token could not recover it (revoked,
 *   rotated away, or absent) — or the stored cookie could not be
 *   decoded at all, so no session can be recovered from it. The
 *   student must sign in again.
 * - `verification_unavailable` — Supabase could not be reached or
 *   answered a temporary failure (retryable fetch error, 408/429/5xx).
 *   The session may well be valid; callers must answer 503 / keep the
 *   current page, never a login bounce.
 *
 * The refresh is attempted at most once per resolution, and the retried
 * `getUser()` at most once. Rotated cookies persist through the client's
 * existing `setAll` wiring (server client and middleware client alike);
 * in Server Components Next.js makes cookies read-only, but middleware
 * runs this same resolver first on every matched request and persists
 * the rotation there.
 */

import type { AuthError, SupabaseClient, User } from '@supabase/supabase-js';
import { isAuthError, isAuthSessionMissingError } from '@supabase/supabase-js';
import { isTemporaryAuthVerificationError } from '@/lib/supabase/auth-errors';

export type VerifiedSessionStatus =
  | 'authenticated'
  | 'anonymous'
  | 'session_expired'
  | 'verification_unavailable';

export interface VerifiedSession {
  status: VerifiedSessionStatus;
  user: User | null;
  /** The decisive auth error for non-authenticated outcomes (logging / classification reuse). */
  error: AuthError | null;
  /** True when this resolution recovered the session via an explicit refresh. */
  refreshed: boolean;
}

type GetUserOutcome =
  | { kind: 'result'; user: User | null; error: AuthError | null }
  | { kind: 'thrown'; thrown: unknown };

/**
 * auth-js returns most failures as values, but it THROWS when the stored
 * session cookie cannot even be read: an sb-*-auth-token cookie whose
 * base64 payload is corrupt makes the SSR storage decoder throw before
 * any verification request happens. Left uncaught, that throw crashed
 * every request carrying the cookie — protected pages answered 500 and,
 * because the middleware resolves sessions for /api/auth/* too, POST
 * /api/auth/signin died before the sign-in handler could replace the
 * dead cookie with a fresh session. Convert the throw back into the
 * classification flow: a thrown AuthError classifies exactly as if it
 * had been returned; anything else means the presented cookie is
 * undecodable, which the caller of this helper reports as
 * `session_expired` — the session is over, not temporarily
 * unverifiable, and a fresh password sign-in stays reachable.
 */
async function tryGetUser(supabase: SupabaseClient<any>): Promise<GetUserOutcome> {
  try {
    const { data, error } = await supabase.auth.getUser();
    return { kind: 'result', user: data.user, error };
  } catch (thrown) {
    return { kind: 'thrown', thrown };
  }
}

function unavailable(error: AuthError | null): VerifiedSession {
  return { status: 'verification_unavailable', user: null, error, refreshed: false };
}

function expired(error: AuthError | null): VerifiedSession {
  return { status: 'session_expired', user: null, error, refreshed: false };
}

/**
 * Resolve and classify the session held by an existing Supabase client.
 * The client may be the shared server client (route handlers, server
 * components) or the middleware client — cookie persistence flows through
 * whichever `setAll` the client was built with.
 */
export async function getVerifiedUser(
  supabase: SupabaseClient<any>,
): Promise<VerifiedSession> {
  const first = await tryGetUser(supabase);
  if (first.kind === 'result' && first.user && !first.error) {
    return { status: 'authenticated', user: first.user, error: null, refreshed: false };
  }
  if (first.kind === 'thrown' && !isAuthError(first.thrown)) {
    // The stored cookie could not be decoded, so no session can be
    // recovered from it and no verification was ever attempted. The
    // presented session is expired — never authenticated, and never a
    // temporary failure: callers must not 503 a fresh sign-in over a
    // cookie that a successful sign-in is about to replace.
    return expired(null);
  }
  const firstError = first.kind === 'result' ? first.error : (first.thrown as AuthError);
  if (isTemporaryAuthVerificationError(firstError)) return unavailable(firstError);

  // The access token was rejected (or absent) for a non-temporary reason.
  // If a session with a refresh token is stored, one explicit refresh is
  // the difference between "signed-in student" and the old flat 401.
  let session: { refresh_token?: string } | null = null;
  try {
    const stored = await supabase.auth.getSession();
    if (isTemporaryAuthVerificationError(stored.error)) return unavailable(stored.error);
    session = stored.data.session;
  } catch {
    // A storage read failure leaves the original getUser() verdict in
    // charge; classification below proceeds from the stored-session-less
    // evidence instead of throwing into page renders.
    session = null;
  }

  if (session?.refresh_token) {
    const refresh = await supabase.auth.refreshSession();
    if (refresh.error) {
      return isTemporaryAuthVerificationError(refresh.error)
        ? unavailable(refresh.error)
        : expired(refresh.error);
    }
    const retry = await tryGetUser(supabase);
    if (retry.kind === 'result' && retry.user && !retry.error) {
      return { status: 'authenticated', user: retry.user, error: null, refreshed: true };
    }
    if (retry.kind === 'thrown' && !isAuthError(retry.thrown)) return expired(null);
    const retryError = retry.kind === 'result' ? retry.error : (retry.thrown as AuthError);
    if (isTemporaryAuthVerificationError(retryError)) return unavailable(retryError);
    return expired(retryError ?? refresh.error);
  }

  if (session) {
    // A stored session exists but carries no refresh token and its
    // access token was just rejected: the session is over.
    return expired(firstError);
  }
  if (!firstError || isAuthSessionMissingError(firstError)) {
    return { status: 'anonymous', user: null, error: firstError, refreshed: false };
  }
  // No stored session could be read, yet verifying presented credentials
  // produced a rejection (e.g. a 401 for the presented token): the
  // session that was presented is expired, not absent.
  return expired(firstError);
}

/**
 * Convenience wrapper for server contexts: builds the shared server
 * client and resolves its session. Imported lazily so middleware (which
 * passes its own client to `getVerifiedUser`) never pulls `next/headers`
 * into its module graph through this file.
 */
export async function getVerifiedUserFromServerClient(): Promise<VerifiedSession> {
  const { createClient } = await import('@/lib/supabase/server');
  return getVerifiedUser(await createClient());
}
