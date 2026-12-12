import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { capturePayPalStoreOrder, isPayPalDecline } from '@/lib/store/paypal-checkout';
import { finalizePayPalStoreOrder, recordStoreOrderFailure } from '@/lib/store/finalize-paypal-store-order';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Capture an approved PayPal store order and settle it.
 *
 * The buyer proves ownership with the order's confirmation token (guest) —
 * the PayPal order ID alone is never trusted: the capture is re-verified
 * against the stored order amount, currency and binding in the finalizer.
 * A decline records the failure, fulfills nothing, and returns a plain
 * retryable error.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : '';
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  if (!orderId || !token) {
    return NextResponse.json({ error: 'Order and confirmation token are required.' }, { status: 400 });
  }

  let db;
  try {
    db = await requireAdminClient();
  } catch {
    return NextResponse.json({ error: 'Payment service is temporarily unavailable.' }, { status: 503 });
  }

  const { data: order, error } = await db
    .from('store_orders')
    .select('id,status,billing_provider,provider_session_id,provider_payment_id,confirmation_token')
    .eq('id', orderId)
    .maybeSingle();
  if (error || !order || order.confirmation_token !== token) {
    return NextResponse.json({ error: 'This order could not be verified.' }, { status: 404 });
  }
  if (order.status === 'paid') {
    return NextResponse.json({ ok: true, orderId, status: 'paid', alreadyFinalized: true });
  }
  if (order.billing_provider !== 'paypal' || !order.provider_session_id) {
    return NextResponse.json({ error: 'This order is not awaiting a PayPal payment.' }, { status: 409 });
  }
  if (!['pending', 'failed'].includes(order.status)) {
    return NextResponse.json({ error: 'This order is no longer awaiting payment.' }, { status: 409 });
  }

  try {
    const capture = await capturePayPalStoreOrder(order.provider_session_id);
    const result = await finalizePayPalStoreOrder(db, capture);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error || 'Payment could not be completed.', orderId, retryable: true },
        { status: result.declined ? 402 : 409 },
      );
    }
    return NextResponse.json({ ok: true, orderId, status: 'paid', alreadyFinalized: Boolean(result.alreadyFinalized) });
  } catch (captureError) {
    const declined = isPayPalDecline(captureError);
    await recordStoreOrderFailure(
      db,
      orderId,
      'paypal',
      captureError instanceof Error ? captureError.message : 'PayPal capture failed.',
    );
    logger.error('[store/paypal-capture] capture failed', captureError, { orderId });
    return NextResponse.json(
      {
        error: declined
          ? 'Your PayPal payment was declined. No charge was completed and nothing was fulfilled. Try again or use another payment method.'
          : 'We could not complete your PayPal payment. No order was fulfilled. Please try again.',
        orderId,
        retryable: true,
      },
      { status: declined ? 402 : 502 },
    );
  }
}
