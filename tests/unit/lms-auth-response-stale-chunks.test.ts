// @vitest-environment node
import { NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { createAuthResponseClient } from '@/lib/supabase/auth-response';

// The fresh sign-in here is UNCHUNKED (one base cookie). A stale chunked
// session from an older, larger session (.0–.4) must still be expired, or
// the stale chunks can be reassembled in front of the new cookie and the
// learner loops back to /login after every successful sign-in (Crystal
// Simms workbook login loop, Dec 2026).
vi.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, options: {
    cookies: { setAll: (values: unknown[]) => void };
  }) => ({
    auth: {
      signInWithPassword() {
        options.cookies.setAll([
          { name: 'sb-project-auth-token', value: 'new-session', options: { path: '/', maxAge: 3600 } },
        ]);
      },
    },
  }),
}));

const config = { url: 'https://project.supabase.co', anonKey: 'example-public-key' };

describe('LMS sign-in response expires stale chunked sessions', () => {
  it('expires the base name and every chunked variant the fresh session does not use', () => {
    const { client, writeCookies } = createAuthResponseClient(config, () => []);
    void client.auth.signInWithPassword({ email: 'learner@example.org', password: 'fixture-only' });
    const response = NextResponse.json({ success: true });

    writeCookies(response, 'lms.elevateforhumanity.org');
    const cookies = response.headers.getSetCookie();
    // Fresh base + its host-only expiry + every chunked variant (.0–.4),
    // each expired in BOTH scopes (host-only and domain).
    expect(cookies).toHaveLength(12);
    expect(cookies[0]).toMatch(/^sb-project-auth-token=new-session;.*Domain=\.elevateforhumanity\.org/);
    expect(cookies[1]).toBe('sb-project-auth-token=; Path=/; Max-Age=0; Secure; SameSite=Lax');
    expect(cookies[2]).toBe('sb-project-auth-token.0=; Path=/; Max-Age=0; Secure; SameSite=Lax');
    expect(cookies[3]).toBe('sb-project-auth-token.0=; Path=/; Max-Age=0; Secure; SameSite=Lax; Domain=.elevateforhumanity.org');
    expect(cookies[4]).toBe('sb-project-auth-token.1=; Path=/; Max-Age=0; Secure; SameSite=Lax');
    expect(cookies[5]).toBe('sb-project-auth-token.1=; Path=/; Max-Age=0; Secure; SameSite=Lax; Domain=.elevateforhumanity.org');
    expect(cookies[6]).toBe('sb-project-auth-token.2=; Path=/; Max-Age=0; Secure; SameSite=Lax');
    expect(cookies[7]).toBe('sb-project-auth-token.2=; Path=/; Max-Age=0; Secure; SameSite=Lax; Domain=.elevateforhumanity.org');
    expect(cookies[8]).toBe('sb-project-auth-token.3=; Path=/; Max-Age=0; Secure; SameSite=Lax');
    expect(cookies[9]).toBe('sb-project-auth-token.3=; Path=/; Max-Age=0; Secure; SameSite=Lax; Domain=.elevateforhumanity.org');
    expect(cookies[10]).toBe('sb-project-auth-token.4=; Path=/; Max-Age=0; Secure; SameSite=Lax');
    expect(cookies[11]).toBe('sb-project-auth-token.4=; Path=/; Max-Age=0; Secure; SameSite=Lax; Domain=.elevateforhumanity.org');
  });
});
