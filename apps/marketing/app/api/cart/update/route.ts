import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { publicUrl } from '@/lib/routing/public-origin';

const STORE_ORIGIN = 'https://store.elevateforhumanity.org';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function cartUrl(request: NextRequest, error?: string) {
  const url = publicUrl(request, '/store/cart', STORE_ORIGIN);
  if (error) url.searchParams.set('error', error);
  return url;
}

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;

  if (!user) return NextResponse.redirect(publicUrl(request, '/login?redirect=/store/cart', STORE_ORIGIN), 303);

  const form = await request.formData().catch(() => null);
  const itemId = String(form?.get('itemId') || '').trim();
  const quantity = Number(form?.get('quantity'));

  if (!/^[0-9a-f-]{36}$/i.test(itemId) || !Number.isInteger(quantity) || quantity < 0 || quantity > 10) {
    return NextResponse.redirect(cartUrl(request, 'cart-update-invalid'), 303);
  }

  if (quantity === 0) {
    const { error } = await supabase
      .from('cart_items')
      .delete()
      .eq('id', itemId)
      .eq('user_id', user.id);
    return NextResponse.redirect(cartUrl(request, error ? 'cart-update-failed' : undefined), 303);
  }

  const { error } = await supabase
    .from('cart_items')
    .update({ quantity })
    .eq('id', itemId)
    .eq('user_id', user.id);

  return NextResponse.redirect(cartUrl(request, error ? 'cart-update-failed' : undefined), 303);
}
