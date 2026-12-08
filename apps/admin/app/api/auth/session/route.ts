/**
 * GET /api/auth/session
 * Returns current user session info
 */
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request) {
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {{
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      }},
      {{ status: 503, headers: {{ 'Retry-After': '30' }} }},
    );
  }
  const user = verifiedSession.user;
  const error = verifiedSession.error;

  if (error || !user) {
    return NextResponse.json({ user: null, session: null }, { status: 401 });
  }

  return NextResponse.json({
    user,
    session: { expires_at: user.app_metadata?.exp },
    service: process.env.SERVICE_NAME ?? 'admin',
  });
}
