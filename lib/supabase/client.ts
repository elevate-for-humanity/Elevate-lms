import { logger } from '@/lib/logger';
/**
 * Supabase Browser Client
 * For use in Client Components only
 *
 * Requires real configuration; connection failures must never look like empty data.
 */

import { createBrowserClient as createSupabaseBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getBrowserPublicSupabaseConfig } from '@/lib/supabase/public-config';
import { getBrowserAuthFetch } from '@/lib/supabase/browser-auth-fetch';

// @supabase/ssr returns a cached browser client. Install listeners and wrappers
// once per client, rather than stacking another auth layer on every render.
const initializedBrowserClients = new WeakSet<SupabaseClient<any>>();

export function createBrowserClient(): SupabaseClient<any> {
  // process.env.NEXT_PUBLIC_* is inlined by Next.js at build time.
  // Fallback literals ensure the client works even when Turbopack
  // fails to inline env vars in dev (known issue with some env setups).
  const config = getBrowserPublicSupabaseConfig();
  const supabaseUrl = config?.url;
  const supabaseAnonKey = config?.anonKey;

  const misconfigured =
    !supabaseUrl ||
    !supabaseAnonKey ||
    supabaseAnonKey === 'placeholder' ||
    supabaseUrl.includes('placeholder');

  if (misconfigured) {
    throw new Error('SUPABASE_CONFIGURATION_MISSING: Database connection configuration is unavailable.');
  }

  try {
    const hostname = typeof window === 'undefined' ? '' : window.location.hostname;
    const sharedPortalSession =
      hostname === 'elevateforhumanity.org' || hostname.endsWith('.elevateforhumanity.org');
    const client = createSupabaseBrowserClient(supabaseUrl, supabaseAnonKey, {
      global: { fetch: getBrowserAuthFetch(supabaseUrl) },
      cookieOptions: sharedPortalSession
        ? {
            domain: '.elevateforhumanity.org',
            path: '/',
            secure: true,
            sameSite: 'lax',
          }
        : { path: '/', sameSite: 'lax' },
    });

    if (initializedBrowserClients.has(client)) return client;

    // Silently clear stale sessions when the refresh token is invalid or expired.
    // Without this, Supabase logs "Invalid Refresh Token: Refresh Token Not Found"
    // as an unhandled error every time a user with an old session cookie visits
    // any page — it's expected browser behaviour, not an application error.
    // NOTE: no onAuthStateChange sign-out lives here on purpose. A previous
    // version signed the browser out locally whenever a refresh returned no
    // session — but the stored token can be stale because the middleware or
    // another tab already rotated it, while the valid session still lives in
    // the cookie the sign-in just set. Signing out locally deleted that
    // valid session and bounced the learner back to /login after every
    // successful sign-in (Crystal Simms workbook login loop, Dec 2026).
    // An absent session is already the anonymous state; nothing here needs
    // to delete storage to express it.

    // Intercept token refresh errors by wrapping getSession — Supabase fires
    // these synchronously on client init when the stored refresh token is stale.
    // A stale stored token must NEVER delete the current session: the token
    // can be stale because the middleware or another tab already rotated it,
    // while the valid session still lives in the cookie the sign-in just set.
    // A previous version called signOut({ scope: 'local' }) here, which
    // deleted that valid session and bounced the learner back to /login after
    // every successful sign-in (Crystal Simms workbook login loop, Dec 2026).
    // Report the anonymous state and leave storage alone — the next sign-in
    // overwrites the stale value, and the middleware resolves the live one.
    const originalGetSession = client.auth.getSession.bind(client.auth);
    client.auth.getSession = async () => {
      const result = await originalGetSession();
      if (
        result.error &&
        (result.error.message?.includes('Refresh Token Not Found') ||
          result.error.message?.includes('Invalid Refresh Token') ||
          result.error.message?.includes('refresh_token_not_found'))
      ) {
        return { data: { session: null }, error: null };
      }
      return result;
    };

    // HttpOnly administrator preview cookies are separate from Supabase's
    // browser session. Clear them before a client-side sign-out navigates away.
    if (hostname === 'lms.elevateforhumanity.org' || hostname === 'app.elevateforhumanity.org') {
      const signOut = client.auth.signOut.bind(client.auth);
      client.auth.signOut = async (options) => {
        if (options?.scope === 'others') return signOut(options);
        const [result, response] = await Promise.all([
          signOut(options),
          fetch('/api/admin/preview', { method: 'DELETE', credentials: 'same-origin' }),
        ]);
        if (!response.ok) throw new Error('Administrator preview could not be cleared during sign-out.');
        return result;
      };
    }

    initializedBrowserClients.add(client);
    return client;
  } catch (error) {
    logger.error('[Supabase Browser] Client initialization failed', error);
    throw error;
  }
}

// Legacy export for backwards compatibility
export const createClient = createBrowserClient;

// No-op cache reset for dynamic config updates (called from public-config.ts)
export function resetSupabaseBrowserClientCache(): void {
  // The SSR SDK owns the browser singleton; retain it and its refresh backoff.
  // This function exists for API compatibility
}
