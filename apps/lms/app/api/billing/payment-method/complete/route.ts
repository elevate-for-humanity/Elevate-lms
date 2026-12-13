import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { publicUrl } from '@/lib/routing/public-origin';
import { siteUrls } from '@/lib/utils/site-urls';

// Legacy setup callbacks cannot save a payment method. Current invoice and
// PayPal agreement status is shown on the authenticated billing page.
export async function GET(request: NextRequest) {
  const db = await createClient();
  const verifiedSession = await getVerifiedUser(db);
  const user = verifiedSession.user;
  const destination = user
    ? '/account/payment-methods'
    : '/login?redirect=/account/payment-methods';
  return NextResponse.redirect(publicUrl(request, destination, siteUrls.app));
}
