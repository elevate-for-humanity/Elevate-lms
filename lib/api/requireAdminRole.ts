import { NextResponse } from 'next/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';

/**
 * API route guard: returns 401/403 NextResponse if user is not admin.
 * Returns null if authorized (caller should proceed).
 */
export async function requireAdminRole(): Promise<NextResponse | null> {
  const supabase = await createClient();
  // Shared session resolution: an expired access token with a valid
  // refresh token authenticates instead of answering 401, and a
  // temporary verification failure answers a retryable 503.
  const session = await getVerifiedUser(supabase);

  if (session.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }

  if (session.status !== 'authenticated' || !session.user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const user = session.user;

  const admin = await requireAdminClient();
  const db = admin || supabase;

  const { data: profile } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile || (profile.role !== 'admin' && profile.role !== 'super_admin')) {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  return null; // Authorized
}
