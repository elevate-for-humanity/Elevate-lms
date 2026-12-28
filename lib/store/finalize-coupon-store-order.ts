import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { sendStoreOrderReceipt } from './order-receipt';
import { grantStoreOrderEntitlements } from './finalize-paypal-store-order';
import {
  recordStorePromoRedemption,
  validateStorePromoCode,
  type StorePromoCode,
} from './promo-codes';

type OrderSnapshotItem = {
  product_id: string;
  slug: string;
  name: string;
  unit_price_cents: number;
  quantity: number;
  type?: string | null;
  requires_shipping?: boolean | null;
  track_inventory?: boolean | null;
};

export type FinalizeCouponResult = {
  success: boolean;
  orderId?: string;
  alreadyFinalized?: boolean;
  error?: string;
};

/**
 * Settle a store order whose promo code covered the full amount due.
 *
 * No payment provider is involved: the promo redemption IS the payment
 * instrument, so the order's provider fields record the coupon rail and
 * the redemption ID. Everything else mirrors the PayPal settlement —
 * the pending -> paid transition is the idempotency boundary, digital
 * entitlements are granted only to an account buyer (a guest keeps the
 * receipt/confirmation link as the purchase record), tracked inventory
 * is decremented once, the buyer's saved cart is cleared, and the
 * receipt email is sent once. The promo is re-validated at settle time
 * so a code exhausted or deactivated between cart and settlement never
 * fulfills.
 */
export async function finalizeCouponStoreOrder(
  db: SupabaseClient,
  input: { orderId: string },
): Promise<FinalizeCouponResult> {
  const { data: order, error: orderError } = await db
    .from('store_orders')
    .select(
      'id,user_id,guest_email,status,total_cents,discount_cents,coupon_code,items,billing_provider',
    )
    .eq('id', input.orderId)
    .maybeSingle();
  if (orderError || !order) {
    logger.error('[store/coupon-finalize] order not found', orderError ?? undefined, {
      orderId: input.orderId,
    });
    return { success: false, error: 'Store order was not found.' };
  }
  if (order.billing_provider !== 'coupon' || !order.coupon_code) {
    return { success: false, orderId: order.id, error: 'This order is not a coupon order.' };
  }
  if (Number(order.total_cents) !== 0) {
    return {
      success: false,
      orderId: order.id,
      error: 'Coupon settlement requires a zero amount due.',
    };
  }

  const items = (Array.isArray(order.items) ? order.items : []) as OrderSnapshotItem[];
  if (!items.length) return { success: false, orderId: order.id, error: 'Store order has no item snapshot.' };
  const snapshotTotal = items.reduce(
    (sum, item) => sum + Number(item.unit_price_cents) * Number(item.quantity),
    0,
  );
  const discountCents = Number(order.discount_cents || 0);
  if (snapshotTotal - discountCents !== 0) {
    return {
      success: false,
      orderId: order.id,
      error: 'Store order lines do not match the coupon discount.',
    };
  }

  const paymentId = `coupon:${order.coupon_code}`;

  if (order.status === 'paid') {
    // Retry of an already-settled coupon order: re-run the idempotent
    // grants so a first pass that recorded the settlement but failed a
    // grant heals here instead of stranding the buyer.
    const failures = await grantStoreOrderEntitlements(
      db,
      { id: order.id, user_id: order.user_id, items },
      { provider: 'coupon', paymentId },
      new Date().toISOString(),
    );
    if (failures.length) {
      return {
        success: false,
        orderId: order.id,
        error: `Order is settled but access could not be granted for: ${failures.join('; ')}`,
      };
    }
    return { success: true, orderId: order.id, alreadyFinalized: true };
  }
  if (!['pending', 'failed'].includes(order.status)) {
    return { success: false, orderId: order.id, error: `Store order is ${order.status}.` };
  }

  const validation = await validateStorePromoCode(db, order.coupon_code, snapshotTotal);
  if (!validation.valid) {
    return { success: false, orderId: order.id, error: validation.error };
  }
  const promo: StorePromoCode = validation.promo!;
  if ((validation.discountCents ?? 0) !== discountCents) {
    return {
      success: false,
      orderId: order.id,
      error: 'Coupon discount changed since checkout; order not settled.',
    };
  }

  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await db
    .from('store_orders')
    .update({
      status: 'paid',
      billing_provider: 'coupon',
      provider_payment_id: paymentId,
      payment_failure_reason: null,
      notes: `Coupon ${promo.code} covered the full amount ${now}`,
      updated_at: now,
    })
    .eq('id', order.id)
    .in('status', ['pending', 'failed'])
    .select('id')
    .maybeSingle();
  if (updateError || !updated) {
    const { data: recheck } = await db
      .from('store_orders')
      .select('status,billing_provider')
      .eq('id', order.id)
      .maybeSingle();
    if (recheck?.status === 'paid' && recheck?.billing_provider === 'coupon') {
      return finalizeCouponStoreOrder(db, input);
    }
    return {
      success: false,
      orderId: order.id,
      error: 'The order could not be settled with the coupon.',
    };
  }

  await recordStorePromoRedemption(db, {
    promo,
    userId: order.user_id,
    email: order.guest_email,
    orderId: order.id,
    discountCents,
  });

  const grantFailures = await grantStoreOrderEntitlements(
    db,
    { id: order.id, user_id: order.user_id, items },
    { provider: 'coupon', paymentId },
    now,
  );
  if (order.user_id) {
    const productIds = items.map((item) => item.product_id).filter(Boolean);
    if (productIds.length) {
      await db.from('cart_items').delete().eq('user_id', order.user_id).in('product_id', productIds);
    }
  }

  for (const item of items.filter((row) => row.track_inventory)) {
    const { data: product } = await db
      .from('products')
      .select('inventory_quantity')
      .eq('id', item.product_id)
      .maybeSingle();
    if (!product || product.inventory_quantity === null) continue;
    await db
      .from('products')
      .update({ inventory_quantity: Math.max(0, Number(product.inventory_quantity) - Number(item.quantity || 0)) })
      .eq('id', item.product_id);
  }

  const receipt = await sendStoreOrderReceipt(db, order.id);
  if (!receipt.sent && !receipt.alreadySent) {
    logger.warn('[store/coupon-finalize] receipt not sent', { orderId: order.id, error: receipt.error });
  }
  if (grantFailures.length) {
    // The settlement and receipt stand, but the buyer does not yet have
    // what they ordered. Report failure so the caller retries; the retry
    // takes the already-paid path above and re-runs the idempotent grants.
    return {
      success: false,
      orderId: order.id,
      error: `Order is settled but access could not be granted for: ${grantFailures.join('; ')}`,
    };
  }
  return { success: true, orderId: order.id };
}
