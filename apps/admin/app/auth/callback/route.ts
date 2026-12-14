/**
 * Admin Auth Callback
 * Handles OAuth callbacks through the server Supabase client so the exchanged
 * session is written to the shared .elevateforhumanity.org auth cookies.
 */
import { NextResponse } from 'next/server';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { validateRedirect } from '@/lib/auth/validate-redirect';
import { getPublicOrigin } from '@/lib/routing/public-origin';
import { siteUrls } from '@/lib/utils/site-urls';
import { normalizeRoles, ADMIN_ROLES } from '@/lib/rbac/role-matrix';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');
  const requestedNext = requestUrl.searchParams.get('next');
  const next = validateRedirect(requestedNext, '/dashboard');
  // Redirect from the public origin, never origin: behind the
  // proxy hop that is the internal bind origin (0.0.0.0:3000).
  const origin = getPublicOrigin(request, siteUrls.admin);

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(new URL('/login?error=auth_unavailable', origin));
  }

  if (!code) {
    return NextResponse.redirect(new URL('/login?error=missing_oauth_code', origin));
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.user) {
    return NextResponse.redirect(new URL('/login?error=oauth_failed', origin));
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', data.user.id)
    .maybeSingle();

  if (profileError || !profile?.role) {
    await supabase.auth.signOut();
    return NextResponse.redirect(new URL('/login?error=profile_unavailable', origin));
  }

  const { data: roleRows } = await supabase
    .from('user_roles')
    .select('roles(name)')
    .eq('user_id', data.user.id);

  const secondaryRoles = (roleRows ?? [])
    .map((row) => (row as { roles?: { name?: unknown } | null }).roles?.name)
    .filter((role): role is string => typeof role === 'string');
  const effectiveRoles = normalizeRoles([profile.role, ...secondaryRoles]);
  const allowed = effectiveRoles.some((role) => ADMIN_ROLES.includes(role));

  if (!allowed) {
    await supabase.auth.signOut();
    return NextResponse.redirect(new URL('/login?error=forbidden', origin));
  }

  // Tell the owner an administrator signed in through SSO. Best-effort.
  try {
    const { notifyPortalAuthEvent } = await import('@/lib/auth/portal-auth-notify');
    await notifyPortalAuthEvent({
      event: 'signin',
      portal: 'Admin',
      userId: data.user.id,
      email: data.user.email,
      extra: { role: profile.role, method: 'sso' },
    });
  } catch {
    // Sign-in succeeded; monitoring is best-effort and isolated.
  }

  return NextResponse.redirect(new URL(next, origin));
}
