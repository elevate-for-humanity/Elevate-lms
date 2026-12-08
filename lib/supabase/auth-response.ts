import { createServerClient, type CookieMethodsServer } from '@supabase/ssr';
import type { NextResponse } from 'next/server';
import { sessionCookieOptions } from '@/lib/auth/session-cookie-options';
import { createBrowserAuthFetch } from '@/lib/supabase/browser-auth-fetch';
import { timedFetch } from '@/lib/supabase/timed-fetch';

/** Attach auth cookies to the response that actually completes sign-in. */
export function createAuthResponseClient(
  config: { url: string; anonKey: string },
  getAll: CookieMethodsServer['getAll'],
) {
  const pending: Parameters<NonNullable<CookieMethodsServer['setAll']>>[0] = [];
  const client = createServerClient(config.url, config.anonKey, {
    global: { fetch: createBrowserAuthFetch(config.url, { fetchImpl: timedFetch }) },
    cookies: { getAll, setAll: (values) => { pending.push(...values); } },
  });

  function writeCookies(response: NextResponse, hostname: string) {
    for (const { name, value, options } of pending) {
      response.cookies.set(name, value, sessionCookieOptions(options, hostname));
    }

    if (!sessionCookieOptions<{ domain?: string }>({}, hostname).domain) return;
    const authCookies = new Set(pending.map(({ name }) => name).filter((name) =>
      /^sb-[a-z0-9-]+-auth-token(?:\.\d+)?$/.test(name),
    ));
    for (const name of authCookies) {
      // A host-only cookie can shadow the newly issued domain cookie. Append
      // its expiry after setting fresh cookies, which are keyed by name in Next.
      response.headers.append('Set-Cookie', `${name}=; Path=/; Max-Age=0; Secure; SameSite=Lax`);
    }
  }

  return { client, writeCookies };
}
