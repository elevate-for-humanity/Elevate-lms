import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { capturePayPalStoreOrder, getPayPalStoreOrder } from './paypal-checkout';
import { finalizePayPalStoreOrder, recordStoreOrderFailure } from './finalize-paypal-store-order';

export type PayPalCaptureRecoveryResult = {
  checked: number;
  captured: number;
  alreadyCaptured: number;
  failed: number;
  errors: number;
  results: Array<{ orderId: string; outcome: string; error?: string }>;
};

/**
 * Recovery sweep for approved-but-uncaptured PayPal store orders.
 *
 * A store order strands at `pending` whenever the buyer's return to the
 * confirmation page never completes the capture — the tab closes, the
 * return URL is mangled in transit, or (Dec 27, 2026) the confirmation
 * page itself misread the return parameters and never attempted the
 * capture at all. The money state at PayPal is the truth, so this sweep
 * reconciles from PayPal's record, never from the local row:
 *
 *   PayPal COMPLETED (captured elsewhere) -> finalize from the read-back
 *   PayPal APPROVED                       -> capture now, then finalize
 *   PayPal VOIDED / expired / not found   -> fail the order, reason recorded
 *   PayPal CREATED / PAYER_ACTION_REQUIRED and the order is >24h old
 *                                         -> fail as never approved
 *
 * Nothing is left silently pending: every stranded order ends the sweep
 * paid, failed with a recorded reason, or counted as an error for the
 * next run. Runs on the cron-scheduler 5-minute queue-processors
 * carrier via /api/cron/store-paypal-recovery.
 */
export async function recoverStrandedPayPalStoreOrders(
  db: SupabaseClient,
  options: { now?: Date; minAgeMinutes?: number; abandonAfterHours?: number; limit?: number } = {},
): Promise<PayPalCaptureRecoveryResult> {
  const now = options.now ?? new Date();
  const minAgeMinutes = options.minAgeMinutes ?? 3;
  const abandonAfterHours = options.abandonAfterHours ?? 24;
  const limit = options.limit ?? 25;
  const cutoff = new Date(now.getTime() - minAgeMinutes * 60_000).toISOString();

  const { data: orders, error } = await db
    .from('store_orders')
    .select('id,provider_session_id,created_at')
    .eq('billing_provider', 'paypal')
    .eq('status', 'pending')
    .not('provider_session_id', 'is', null)
    .lt('created_at', cutoff)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);

  const result: PayPalCaptureRecoveryResult = {
    checked: 0,
    captured: 0,
    alreadyCaptured: 0,
    failed: 0,
    errors: 0,
    results: [],
  };

  for (const order of orders || []) {
    result.checked += 1;
    const paypalOrderId = String(order.provider_session_id);
    try {
      const summary = await getPayPalStoreOrder(paypalOrderId);
      const status = summary.status.toUpperCase();

      if (status === 'COMPLETED' && summary.captureId) {
        const settled = await finalizePayPalStoreOrder(db, summary);
        if (!settled.success) throw new Error(settled.error || 'Finalize failed.');
        result.alreadyCaptured += 1;
        result.results.push({ orderId: order.id, outcome: 'finalized_from_paypal_record' });
        continue;
      }

      if (status === 'APPROVED') {
        const capture = await capturePayPalStoreOrder(paypalOrderId);
        const settled = await finalizePayPalStoreOrder(db, capture);
        if (!settled.success) throw new Error(settled.error || 'Finalize failed.');
        result.captured += 1;
        result.results.push({ orderId: order.id, outcome: 'captured' });
        continue;
      }

      if (status === 'VOIDED') {
        await recordStoreOrderFailure(db, order.id, 'paypal', 'PayPal order was voided before capture.');
        result.failed += 1;
        result.results.push({ orderId: order.id, outcome: 'failed_voided' });
        continue;
      }

      if (status === 'CREATED' || status === 'PAYER_ACTION_REQUIRED') {
        const ageHours = (now.getTime() - new Date(order.created_at).getTime()) / 3_600_000;
        if (ageHours >= abandonAfterHours) {
          await recordStoreOrderFailure(
            db,
            order.id,
            'paypal',
            'PayPal checkout was never approved; the order was abandoned.',
          );
          result.failed += 1;
          result.results.push({ orderId: order.id, outcome: 'failed_never_approved' });
        } else {
          result.results.push({ orderId: order.id, outcome: 'awaiting_approval' });
        }
        continue;
      }

      result.errors += 1;
      result.results.push({ orderId: order.id, outcome: 'unknown_paypal_status', error: `PayPal status ${summary.status}` });
      logger.warn('[store/paypal-recovery] unknown PayPal order status', {
        orderId: order.id,
        paypalOrderId,
        status: summary.status,
      });
    } catch (sweepError) {
      const message = sweepError instanceof Error ? sweepError.message : String(sweepError);
      // PayPal answers RESOURCE_NOT_FOUND ("Specified resource ID does
      // not exist") once an uncaptured order has expired out of its
      // system; that is a terminal state, not a transient error —
      // record it instead of retrying forever. (Both pre-fix stranded
      // orders, Dec 13 and Dec 26, read back exactly this way.)
      if (/RESOURCE_NOT_FOUND|INVALID_RESOURCE_ID|does not exist|not found|404/i.test(message)) {
        await recordStoreOrderFailure(db, order.id, 'paypal', 'PayPal order no longer exists (expired before capture).');
        result.failed += 1;
        result.results.push({ orderId: order.id, outcome: 'failed_paypal_order_gone' });
        continue;
      }
      result.errors += 1;
      result.results.push({ orderId: order.id, outcome: 'error', error: message.slice(0, 300) });
      logger.error('[store/paypal-recovery] recovery failed for order', sweepError, { orderId: order.id });
    }
  }

  return result;
}
