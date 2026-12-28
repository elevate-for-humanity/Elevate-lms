import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { siteUrls } from '@/lib/utils/site-urls';
import { isInvictaPlayRequest, playActionsEnabled } from '@/lib/invicta/play-distribution';
import { playBillingProductById } from '@/lib/invicta/play-billing';
import { verifyAndGrantPlayPurchase } from '@/lib/invicta/play-billing-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });

/**
 * Google Play Billing — purchase verification for the Invicta Android
 * app (owner ruling, Dec 27, 2026, 06:12 ET).
 *
 * The Digital Goods API completes the purchase on the device and hands
 * the client a purchase token. The client posts the token here; this
 * route is the ONLY place a Play purchase can become an entitlement,
 * and it grants exclusively through server-side verification against
 * Google's Android Publisher API (lib/invicta/play-billing-server).
 * An unverifiable token, an unknown product, or a purchase in any
 * non-entitled state grants nothing.
 *
 * Actions:
 *   { action: 'verify',  productId, purchaseToken }   — one purchase
 *   { action: 'restore', purchases: [{ productId, purchaseToken }] }
 *     — the client's listPurchases() set, re-verified the same way
 */
export async function POST(request: NextRequest) {
  if (!isInvictaPlayRequest(request.headers)) {
    return json({ error: 'Play Billing verification is only available in the Android app.' }, 403);
  }
  // Held with the rest of the post-approval version (owner rulings,
  // Dec 27, 2026, 06:12 + 06:16 ET): while INVICTA_PLAY_ACTIONS is off
  // the submitted app is the whole product, and this endpoint refuses
  // — the middleware's guard redirect is the first line, this is the
  // endpoint's own enforcement of the same switch.
  if (!playActionsEnabled()) {
    return json({ error: 'Play Billing is not open yet.' }, 403);
  }
  const origin = request.headers.get('origin');
  if (!origin || (origin !== new URL(siteUrls.site).origin && origin !== request.nextUrl.origin)) {
    return json({ error: 'Request origin could not be verified.' }, 403);
  }
  const limit = await applyRateLimit(request, 'strict');
  if (limit) return limit;

  const supabase = await createClient();
  const session = await getVerifiedUser(supabase);
  if (session.status === 'verification_unavailable') {
    return json({ error: 'Sign-in verification is temporarily unavailable.' }, 503);
  }
  if (!session.user) return json({ error: 'Sign in first.' }, 401);
  const db = (await requireAdminClient()) as SupabaseClient<any>;
  const userId = session.user.id;

  const body = await request.json().catch(() => null);

  if (body?.action === 'verify') {
    const productId = typeof body.productId === 'string' ? body.productId : '';
    const purchaseToken = typeof body.purchaseToken === 'string' ? body.purchaseToken : '';
    if (!playBillingProductById(productId) || !purchaseToken) {
      return json({ error: 'That purchase could not be verified. Nothing was charged to your Invicta account.' }, 400);
    }
    const outcome = await verifyAndGrantPlayPurchase(db, { userId, playProductId: productId, purchaseToken });
    if (outcome.ok === false) {
      const status = outcome.reason === 'verification_unavailable' ? 503 : 422;
      return json(
        { error: 'Google Play could not confirm an active subscription for that purchase. Nothing was granted.', reason: outcome.reason },
        status,
      );
    }
    return json({ ok: true, plan: outcome.planSlug, state: outcome.state, granted: outcome.granted });
  }

  if (body?.action === 'restore') {
    const purchases = Array.isArray(body.purchases) ? body.purchases.slice(0, 5) : [];
    const results = [];
    for (const entry of purchases) {
      const productId = typeof entry?.productId === 'string' ? entry.productId : '';
      const purchaseToken = typeof entry?.purchaseToken === 'string' ? entry.purchaseToken : '';
      if (!playBillingProductById(productId) || !purchaseToken) {
        results.push({ productId, ok: false, reason: 'unknown_product' });
        continue;
      }
      const outcome = await verifyAndGrantPlayPurchase(db, { userId, playProductId: productId, purchaseToken });
      results.push(
        outcome.ok === true
          ? { productId, ok: true, plan: outcome.planSlug, state: outcome.state }
          : { productId, ok: false, reason: outcome.reason },
      );
    }
    return json({ ok: true, results });
  }

  return json({ error: 'Unknown billing action.' }, 400);
}
