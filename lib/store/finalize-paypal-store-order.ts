import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { sendStoreOrderReceipt } from './order-receipt';
import { recordStoreUsageEvent } from './usage-tracking';
import type { PayPalCaptureSummary } from './paypal-checkout';
import { fulfillInvictaStoreOrderItems } from '@/lib/invicta/fulfillment';
import { getStorePromoByCode, recordStorePromoRedemption } from './promo-codes';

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

export type FinalizePayPalResult = {
  success: boolean;
  orderId?: string;
  alreadyFinalized?: boolean;
  declined?: boolean;
  error?: string;
};

type PaidOrderRow = {
  id: string;
  user_id: string | null;
  items: OrderSnapshotItem[];
};

/**
 * Grant (or re-grant) the digital entitlements a paid order bought and
 * record the access events. Idempotent: an existing entitlement row is
 * refreshed, never duplicated. Returns the list of grant failures — a
 * payment that records without granting is a defect, so callers must
 * surface a non-empty result instead of reporting success.
 */
export async function grantStoreOrderEntitlements(
  db: SupabaseClient,
  order: PaidOrderRow,
  payment: { provider: string; paymentId: string },
  now: string,
): Promise<string[]> {
  if (!order.user_id) return [];
  const failures: string[] = [];
  for (const item of order.items.filter((row) => !row.requires_shipping)) {
    const values = {
      name: item.name,
      description: `Store purchase: ${item.name}`,
      status: 'active',
      entitlement_type: item.type || 'store_product',
      granted_at: now,
      billing_provider: payment.provider,
      provider_payment_id: payment.paymentId,
      updated_at: now,
    };
    const { data: existing } = await db
      .from('user_entitlements')
      .select('id')
      .eq('user_id', order.user_id)
      .eq('product_id', item.product_id)
      .limit(1)
      .maybeSingle();
    const result = existing?.id
      ? await db.from('user_entitlements').update(values).eq('id', existing.id)
      : await db.from('user_entitlements').insert({ user_id: order.user_id, product_id: item.product_id, ...values });
    if (result.error) {
      failures.push(`${item.product_id}: ${result.error.message}`);
      logger.error('[store/paypal-finalize] entitlement grant failed', undefined, {
        orderId: order.id,
        productId: item.product_id,
        error: result.error.message,
      });
      continue;
    }
    await recordStoreUsageEvent(db, {
      userId: order.user_id,
      productKey: item.slug,
      eventType: 'access',
      source: payment.provider === 'coupon' ? 'coupon_store_order' : 'paypal_store_order',
      metadata: { order_id: order.id, product_id: item.product_id },
    });
  }
  // Invicta items deliver to the credit wallet / app subscription, not to
  // user_entitlements: credit packs grant ledger-backed credits and plan
  // products activate the subscription with its monthly allowance. The
  // grants are keyed by this order, so the idempotent re-grant path above
  // (already-paid retries) heals a failed grant instead of double-granting.
  const invictaFailures = await fulfillInvictaStoreOrderItems(db, {
    userId: order.user_id,
    orderId: order.id,
    items: order.items.map((item) => ({
      product_id: item.product_id,
      slug: item.slug,
      quantity: item.quantity,
    })),
  });
  failures.push(...invictaFailures);
  return failures;
}

/**
 * Settle a store order from a verified PayPal capture.
 *
 * Mirrors the QuickBooks RPC (complete_paid_store_order) for the PayPal rail:
 * amount/currency/order binding is re-verified here, the pending -> paid
 * transition is the idempotency boundary, digital entitlements are granted
 * only to an account buyer (a guest keeps the receipt/confirmation link as
 * the purchase record), tracked inventory is decremented once, and the
 * receipt email is sent once. A declined/denied capture records the failure
 * on the order and fulfills nothing; the buyer can retry checkout.
 */
export async function finalizePayPalStoreOrder(
  db: SupabaseClient,
  capture: PayPalCaptureSummary,
): Promise<FinalizePayPalResult> {
  const orderId = capture.customId?.trim();
  if (!orderId) return { success: false, error: 'PayPal capture is not bound to a store order.' };

  const { data: order, error: orderError } = await db
    .from('store_orders')
    .select('id,user_id,guest_email,status,total_cents,discount_cents,coupon_code,items,billing_provider,provider_session_id,provider_payment_id')
    .eq('id', orderId)
    .maybeSingle();
  if (orderError || !order) {
    logger.error('[store/paypal-finalize] order not found', orderError ?? undefined, { orderId });
    return { success: false, error: 'Store order was not found.' };
  }
  if (order.provider_session_id && capture.paypalOrderId && order.provider_session_id !== capture.paypalOrderId) {
    return { success: false, orderId, error: 'PayPal order does not match this store order.' };
  }
  if (order.status === 'paid' && capture.captureId && order.provider_payment_id === capture.captureId) {
    // A retry of an already-paid order must re-verify the grants, not just
    // the payment: if the first pass recorded the payment but a grant
    // failed, this idempotent re-grant is the only path that heals it.
    const failures = await grantStoreOrderEntitlements(
      db,
      { id: order.id, user_id: order.user_id, items: (Array.isArray(order.items) ? order.items : []) as OrderSnapshotItem[] },
      { provider: 'paypal', paymentId: capture.captureId },
      new Date().toISOString(),
    );
    if (failures.length) {
      return {
        success: false,
        orderId,
        error: `Payment is confirmed but access could not be granted for: ${failures.join('; ')}`,
      };
    }
    return { success: true, orderId, alreadyFinalized: true };
  }

  if (capture.status !== 'COMPLETED') {
    const declined = ['DECLINED', 'DENIED', 'FAILED', 'VOIDED'].includes(capture.status.toUpperCase());
    if (declined && ['pending', 'failed'].includes(order.status)) {
      await db
        .from('store_orders')
        .update({
          status: 'failed',
          billing_provider: 'paypal',
          provider_session_id: capture.paypalOrderId || order.provider_session_id,
          payment_failure_reason: `PayPal capture ${capture.status.toLowerCase()}`,
          notes: 'PayPal payment was declined. No order was fulfilled; checkout can be retried.',
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId)
        .in('status', ['pending', 'failed']);
    }
    return {
      success: false,
      orderId,
      declined,
      error: declined
        ? 'Your PayPal payment was declined. No charge was completed and nothing was fulfilled. Try again or use another payment method.'
        : 'PayPal payment is not confirmed yet.',
    };
  }

  if (!capture.captureId) return { success: false, orderId, error: 'PayPal capture ID is missing.' };
  if ((capture.currency || '').toUpperCase() !== 'USD' || capture.amountCents !== Number(order.total_cents)) {
    logger.error('[store/paypal-finalize] amount mismatch', undefined, {
      orderId,
      expected: order.total_cents,
      captured: capture.amountCents,
      currency: capture.currency,
    });
    return { success: false, orderId, error: 'Paid amount does not match the pending order.' };
  }
  if (!['pending', 'failed'].includes(order.status)) {
    return { success: false, orderId, error: `Store order is ${order.status}.` };
  }

  const items = (Array.isArray(order.items) ? order.items : []) as OrderSnapshotItem[];
  if (!items.length) return { success: false, orderId, error: 'Store order has no item snapshot.' };
  const snapshotTotal = items.reduce((sum, item) => sum + Number(item.unit_price_cents) * Number(item.quantity), 0);
  if (snapshotTotal - Number(order.discount_cents || 0) !== Number(order.total_cents)) {
    return { success: false, orderId, error: 'Store order lines do not match the paid amount.' };
  }

  const now = new Date().toISOString();
  const { data: updated, error: updateError } = await db
    .from('store_orders')
    .update({
      status: 'paid',
      billing_provider: 'paypal',
      provider_session_id: capture.paypalOrderId,
      provider_payment_id: capture.captureId,
      payment_failure_reason: null,
      notes: `PayPal payment confirmed ${now}`,
      updated_at: now,
    })
    .eq('id', orderId)
    .in('status', ['pending', 'failed'])
    .select('id')
    .maybeSingle();
  if (updateError || !updated) {
    const { data: recheck } = await db
      .from('store_orders')
      .select('status,provider_payment_id')
      .eq('id', orderId)
      .maybeSingle();
    if (recheck?.status === 'paid' && recheck.provider_payment_id === capture.captureId) {
      const failures = await grantStoreOrderEntitlements(
        db,
        { id: order.id, user_id: order.user_id, items },
        { provider: 'paypal', paymentId: capture.captureId },
        now,
      );
      if (failures.length) {
        return {
          success: false,
          orderId,
          error: `Payment is confirmed but access could not be granted for: ${failures.join('; ')}`,
        };
      }
      return { success: true, orderId, alreadyFinalized: true };
    }
    return { success: false, orderId, error: 'Payment is confirmed but the order could not be finalized.' };
  }

  // This call performed the pending -> paid transition, so it owns the
  // promo bookkeeping for coupon-assisted orders: record the redemption
  // exactly once here (already-paid retries above never reach this line).
  if (order.coupon_code && Number(order.discount_cents || 0) > 0) {
    const promo = await getStorePromoByCode(db, order.coupon_code);
    if (promo) {
      await recordStorePromoRedemption(db, {
        promo,
        userId: order.user_id,
        email: order.guest_email,
        orderId: order.id,
        discountCents: Number(order.discount_cents),
      });
    } else {
      logger.error('[store/paypal-finalize] coupon code on paid order not found', undefined, {
        orderId,
        code: order.coupon_code,
      });
    }
  }

  // Account buyers get digital access; guests keep the receipt link and can
  // claim access by creating an account with the same email / contacting support.
  const grantFailures = await grantStoreOrderEntitlements(
    db,
    { id: order.id, user_id: order.user_id, items },
    { provider: 'paypal', paymentId: capture.captureId },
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

  const receipt = await sendStoreOrderReceipt(db, orderId);
  if (!receipt.sent && !receipt.alreadySent) {
    logger.warn('[store/paypal-finalize] receipt not sent', { orderId, error: receipt.error });
  }
  if (grantFailures.length) {
    // The payment and receipt stand, but the buyer does not yet have what
    // they bought. Report failure so the caller retries; the retry takes
    // the already-paid path above and re-runs the idempotent grants.
    return {
      success: false,
      orderId,
      error: `Payment is confirmed but access could not be granted for: ${grantFailures.join('; ')}`,
    };
  }
  return { success: true, orderId };
}

/** Record a checkout-start failure (decline/gate/provider error) on the order. */
export async function recordStoreOrderFailure(
  db: SupabaseClient,
  orderId: string,
  provider: string,
  reason: string,
): Promise<void> {
  await db
    .from('store_orders')
    .update({
      status: 'failed',
      billing_provider: provider,
      payment_failure_reason: reason.slice(0, 500),
      notes: 'Checkout did not complete. No order was fulfilled; checkout can be retried.',
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .in('status', ['pending', 'failed']);
}
