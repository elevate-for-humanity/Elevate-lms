import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { sendStoreOrderReceipt } from './order-receipt';
import type { PayPalCaptureSummary } from './paypal-checkout';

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
    .select('id,user_id,status,total_cents,items,billing_provider,provider_session_id,provider_payment_id')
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
  if (snapshotTotal !== Number(order.total_cents)) {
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
      return { success: true, orderId, alreadyFinalized: true };
    }
    return { success: false, orderId, error: 'Payment is confirmed but the order could not be finalized.' };
  }

  // Account buyers get digital access; guests keep the receipt link and can
  // claim access by creating an account with the same email / contacting support.
  if (order.user_id) {
    for (const item of items.filter((row) => !row.requires_shipping)) {
      const values = {
        name: item.name,
        description: `Store purchase: ${item.name}`,
        status: 'active',
        entitlement_type: item.type || 'store_product',
        granted_at: now,
        billing_provider: 'paypal',
        provider_payment_id: capture.captureId,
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
        logger.error('[store/paypal-finalize] entitlement grant failed', undefined, {
          orderId,
          productId: item.product_id,
          error: result.error.message,
        });
      }
    }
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
