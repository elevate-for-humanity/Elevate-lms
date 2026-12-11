import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export interface AuthUser {
  id: string;
  email: string;
  role: string;
}

/**
 * Get authenticated user with role validation.
 * Redirects to login if not authenticated.
 * Redirects to unauthorized if role is invalid.
 */
export async function requireAuth(requiredRoles?: string[]): Promise<AuthUser> {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) {
    redirect('/login?redirect=/');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  const validRoles = requiredRoles || ['admin', 'instructor', 'staff', 'super_admin'];
  
  if (!profile?.role || !validRoles.includes(profile.role)) {
    redirect('/unauthorized');
  }

  return {
    id: user.id,
    email: user.email || '',
    role: profile.role,
  };
}

/**
 * Get authenticated user without role validation.
 * Returns null if not authenticated.
 */
export async function getAuthUser(): Promise<AuthUser | null> {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;

  if (!user) {
    return null;
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  return {
    id: user.id,
    email: user.email || '',
    role: profile?.role || '',
  };
}
