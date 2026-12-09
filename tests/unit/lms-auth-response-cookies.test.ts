// @vitest-environment node
import { NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { createAuthResponseClient } from '@/lib/supabase/auth-response';

vi.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, options: {
    cookies: { setAll: (values: unknown[]) => void };
  }) => ({
    auth: {
      signInWithPassword() {
        options.cookies.setAll([
          { name: 'sb-project-auth-token.0', value: 'new-session', options: { path: '/', maxAge: 3600 } },
          { name: 'sb-project-auth-token.1', value: 'next-chunk', options: { path: '/', maxAge: 3600 } },
        ]);
      },
    },
  }),
}));

const config = { url: 'https://project.supabase.co', anonKey: 'example-public-key' };

describe('LMS sign-in response cookies', () => {
  it.each(['lms.elevateforhumanity.org', 'app.elevateforhumanity.org'])(
    'sends the new session and expires same-named host-only cookies on %s',
    (host) => {
      const { client, writeCookies } = createAuthResponseClient(config, () => []);
      void client.auth.signInWithPassword({ email: 'learner@example.org', password: 'fixture-only' });
      const response = NextResponse.json({ success: true });

      writeCookies(response, host);
      const cookies = response.headers.getSetCookie();
      // Fresh chunks (.0/.1) + their host-only expiries + stale-chunk
      // expiries (.2/.3/.4), each in BOTH scopes (host-only and domain) —
      // a host-only expiry cannot delete a domain-scoped stale chunk.
      expect(cookies).toHaveLength(10);
      expect(cookies[0]).toMatch(/^sb-project-auth-token\.0=new-session;.*Domain=\.elevateforhumanity\.org/);
      expect(cookies[1]).toMatch(/^sb-project-auth-token\.1=next-chunk;.*Domain=\.elevateforhumanity\.org/);
      expect(cookies[2]).toBe('sb-project-auth-token.0=; Path=/; Max-Age=0; Secure; SameSite=Lax');
      expect(cookies[3]).toBe('sb-project-auth-token.1=; Path=/; Max-Age=0; Secure; SameSite=Lax');
      expect(cookies[4]).toBe('sb-project-auth-token.2=; Path=/; Max-Age=0; Secure; SameSite=Lax');
      expect(cookies[5]).toBe('sb-project-auth-token.2=; Path=/; Max-Age=0; Secure; SameSite=Lax; Domain=.elevateforhumanity.org');
      expect(cookies[6]).toBe('sb-project-auth-token.3=; Path=/; Max-Age=0; Secure; SameSite=Lax');
      expect(cookies[7]).toBe('sb-project-auth-token.3=; Path=/; Max-Age=0; Secure; SameSite=Lax; Domain=.elevateforhumanity.org');
      expect(cookies[8]).toBe('sb-project-auth-token.4=; Path=/; Max-Age=0; Secure; SameSite=Lax');
      expect(cookies[9]).toBe('sb-project-auth-token.4=; Path=/; Max-Age=0; Secure; SameSite=Lax; Domain=.elevateforhumanity.org');
    },
  );

  it('writes host-only cookies on non-production domains without expiring the new session', () => {
    const { client, writeCookies } = createAuthResponseClient(config, () => []);
    void client.auth.signInWithPassword({ email: 'learner@example.org', password: 'fixture-only' });
    const response = NextResponse.json({ success: true });

    writeCookies(response, 'preview.example.org');
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toMatch(/^sb-project-auth-token\.0=new-session;/);
    expect(cookies.every((value) => !value.includes('Domain='))).toBe(true);
  });
});
