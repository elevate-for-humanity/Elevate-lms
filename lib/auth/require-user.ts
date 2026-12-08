/**
 * Server-only auth gate for protected pages and layouts.
 *
 * Usage:
 *   const user = await requireUser()                          // any authenticated user
 *   const user = await requireUser({ allowedRoles: ['admin'] }) // role-restricted
 *
 * Redirects to /login?redirect=<path> when unauthenticated.
 * Redirects to /unauthorized when authenticated but wrong role.
 *
 * This is the single server-side gate. Do not add client-side
 * router.push('/login') guards on pages covered by this function
 * or by the proxy.ts middleware perimeter.
 */

import { redirect } from 'next/navigation';
import { headers, cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getRoleDestination } from '@/lib/auth/role-destinations';

// Must stay in sync with UserRole in lib/auth/role-destinations.ts
export type AppRole =
  | 'student'
  | 'instructor'
  | 'admin'
  | 'super_admin'
  | 'org_admin'
  | 'staff'
  | 'program_holder'
  | 'delegate'
  | 'partner'
  | 'sponsor'
  | 'employer'
  | 'mentor'
  | 'creator'
  | 'workforce_board'
  | 'case_manager'
  | 'provider_admin'
  | 'grant_client';

export type AuthUser = {
  id: string;
  email: string;
  role: AppRole | null;
  profile: Record<string, unknown>;
};

/**
 * Resolves the current path from middleware-set headers or cookie.
 * Falls back to /login if the path cannot be determined.
 *
 * In standalone Node.js deployments, Edge middleware custom headers are not
 * reliably propagated to server components, so a cookie is used as fallback.
 */
async function currentPath(): Promise<string> {
  const headersList = await headers();
  const raw =
    headersList.get('x-pathname') ||
    headersList.get('x-url') ||
    headersList.get('x-invoke-path') ||
    '';
  if (raw) {
    try {
      const u = new URL(raw, 'http://localhost');
      return u.pathname + (u.search || '');
    } catch {
      // malformed URL — fall through to cookie
    }
  }

  // Cookie fallback for standalone Node.js runtimes
  try {
    const cookieStore = await cookies();
    const cookie = cookieStore.get('__efh_pathname');
    if (cookie?.value) return cookie.value;
  } catch {
    // cookies() throws during static prerender
  }

  return '/login';
}

export async function requireUser(options?: {
  allowedRoles?: AppRole[];
  redirectTo?: string;
}): Promise<AuthUser> {
  const supabase = await createClient();
  // Shared session resolution: an expired access token with a valid
  // refresh token authenticates instead of bouncing to /login, and a
  // temporary verification failure keeps the current URL (the page's
  // retry boundary renders the unavailable state) instead of logging
  // the user out.
  const session = await getVerifiedUser(supabase);

  if (session.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }

  if (session.status !== 'authenticated' || !session.user) {
    const path =
      options?.redirectTo ?? `/login?redirect=${encodeURIComponent(await currentPath())}`;
    redirect(path);
  }
  const user = session.user;

  const db = await requireAdminClient();
  const { data: profile, error: profileError } = await db
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (profileError) throw new Error('PROFILE_LOOKUP_UNAVAILABLE');
  if (profile?.is_active === false || profile?.suspended === true) redirect('/unauthorized');

  const role = (profile?.role ?? null) as AppRole | null;

  if (options?.allowedRoles?.length) {
    if (!role || !options.allowedRoles.includes(role)) {
      redirect(getRoleDestination(role));
    }
  }

  return {
    id: user.id,
    email: user.email ?? '',
    role,
    profile: profile ?? {},
  };
}
