import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function retiredConnect(request: NextRequest) {
  const db = await createClient();
  const verifiedSession = await getVerifiedUser(db);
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
    error: 'Website-owned merchant onboarding is retired. Use the Elevate billing flow for approved offers and invoices.',
    billingUrl: 'https://app.elevateforhumanity.org/account/payment-methods',
  }, { status: 410 });
}

export const GET = retiredConnect;
export const POST = retiredConnect;
