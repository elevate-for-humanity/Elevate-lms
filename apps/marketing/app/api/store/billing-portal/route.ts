import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Both individual and organization buyers manage Store invoices in Store. */
export async function POST() {
  const sessionClient = await createClient();
  const verifiedSession = await getVerifiedUser(sessionClient);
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
  const error = verifiedSession.error;
  if (error || !user?.id)
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  return NextResponse.json({
    url: 'https://store.elevateforhumanity.org/store/account/billing',
    provider: 'quickbooks',
  });
}
