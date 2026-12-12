import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Compatibility endpoint for older clients. New verification uses secure
// document upload and authorized staff review.
export async function POST() {
  const auth = await createClient();
  const verifiedSession = await getVerifiedUser(auth);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  return NextResponse.json({
    error: 'Automated verification is retired. Use secure document review.',
    url: '/onboarding/learner/verify-identity',
  }, { status: 410 });
}
