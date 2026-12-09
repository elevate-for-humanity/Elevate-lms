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

    const domain = sessionCookieOptions<{ domain?: string }>({}, hostname).domain;
    if (!domain) return;
    const authCookies = new Set(pending.map(({ name }) => name).filter((name) =>
      /^sb-[a-z0-9-]+-auth-token(?:\.\d+)?$/.test(name),
    ));
    for (const name of authCookies) {
      // A host-only cookie can shadow the newly issued domain cookie. Append
      // its expiry after setting fresh cookies, which are keyed by name in Next.
      response.headers.append('Set-Cookie', `${name}=; Path=/; Max-Age=0; Secure; SameSite=Lax`);
    }
    // A stale session can also survive as chunked cookies (.0–.4) from an
    // older, larger session: chunked variants the fresh sign-in does not use
    // are never expired by the loop above, so a stale chunk can be
    // reassembled with the fresh chunks into a corrupt value — which the
    // SDK then treats as an invalid session and deletes, bouncing the
    // learner back to /login after every successful sign-in (Crystal Simms
    // workbook login loop, Dec 2026). Expire every chunked variant that is
    // NOT part of the fresh session.
    const staleChunks = new Set<string>();
    for (const name of authCookies) {
      const base = name.replace(/\.\d+$/, '');
      for (let i = 0; i <= 4; i += 1) {
        const chunk = `${base}.${i}`;
        if (!authCookies.has(chunk)) staleChunks.add(chunk);
      }
    }
    for (const chunk of staleChunks) {
      // Expire BOTH scopes. The stale chunks were most plausibly set
      // domain-scoped by this same sign-in route, and a host-only expiry
      // cannot delete a domain cookie (RFC 6265: different cookie entries).
      // Only names outside the fresh pending set reach this loop, so a fresh
      // session — chunked or not — is never expired here.
      response.headers.append('Set-Cookie', `${chunk}=; Path=/; Max-Age=0; Secure; SameSite=Lax`);
      response.headers.append('Set-Cookie', `${chunk}=; Path=/; Max-Age=0; Secure; SameSite=Lax; Domain=${domain}`);
    }
  }

  return { client, writeCookies };
}
