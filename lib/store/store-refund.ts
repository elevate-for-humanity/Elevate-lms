import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { refundPayPalCapture } from './paypal-checkout';
import { loadQuickBooksConfig, quickBooksRequest } from '@/lib/integrations/quickbooks-client';

/**
 * Store refunds on the existing refunds table (extended by migration with
 * store_order_id/provider columns; student refunds keep their own rows).
 *
 * Flow: buyer self-serve request (confirmation token or account owner) ->
 * admin approve -> provider refund call (PayPal capture refund, or a
 * QuickBooks RefundReceipt against the paid invoice's customer/item) ->
 * recorded outcome on the refunds row and the order status. A provider
 * failure is recorded as approved_provider_failed, never as refunded.
 */

export type StoreRefundRequestResult =
  | { ok: true; refundId: string; amountCents: number; status: string }
  | { ok: false; status: number; error: string };

async function refundedCents(db: SupabaseClient, orderId: string): Promise<number> {
  const { data } = await db
    .from('refunds')
    .select('amount_cents,status')
    .eq('store_order_id', orderId)
    .in('status', ['requested', 'approved', 'completed']);
  return (data ?? []).reduce((sum, row) => sum + Number(row.amount_cents || 0), 0);
}

export async function requestStoreRefund(
  db: SupabaseClient,
  input: { orderId: string; token?: string; userId?: string; reason: string; amountCents?: number },
): Promise<StoreRefundRequestResult> {
  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 1000) {
    return { ok: false, status: 400, error: 'Tell us briefly why you are requesting a refund.' };
  }
  const { data: order, error } = await db
    .from('store_orders')
    .select('id,user_id,guest_email,status,total_cents,billing_provider,confirmation_token')
    .eq('id', input.orderId)
    .maybeSingle();
  const ownsOrder = order && ((input.token && order.confirmation_token === input.token) ||
    (input.userId && order.user_id === input.userId));
  if (error || !order || !ownsOrder) {
    return { ok: false, status: 404, error: 'This order could not be verified.' };
  }
  if (!['paid', 'shipped', 'delivered', 'paid_review', 'partially_refunded'].includes(order.status)) {
    return { ok: false, status: 409, error: 'Only a paid order can be refunded.' };
  }
  const already = await refundedCents(db, order.id);
  const remaining = Number(order.total_cents) - already;
  if (remaining < 1) return { ok: false, status: 409, error: 'This order has already been fully refunded or has a refund in progress.' };
  const amountCents = input.amountCents ?? remaining;
  if (!Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > remaining) {
    return { ok: false, status: 400, error: 'Refund amount must be between $0.01 and the amount still refundable on this order.' };
  }

  const { data: refund, error: insertError } = await db
    .from('refunds')
    .insert({
      student_record_id: null,
      store_order_id: order.id,
      amount_requested: amountCents / 100,
      amount_cents: amountCents,
      reason,
      status: 'requested',
      provider: order.billing_provider,
      requested_by_email: order.guest_email,
    })
    .select('id')
    .single();
  if (insertError || !refund) {
    logger.error('[store/refund] request insert failed', insertError ?? undefined, { orderId: order.id });
    return { ok: false, status: 500, error: 'Your refund request could not be recorded. Please contact support.' };
  }
  return { ok: true, refundId: refund.id, amountCents, status: 'requested' };
}

export type StoreRefundApproveResult =
  | { ok: true; refundId: string; status: string; providerRefundId: string }
  | { ok: false; status: number; error: string };

export async function approveStoreRefund(
  db: SupabaseClient,
  input: { refundId: string; adminUserId: string },
): Promise<StoreRefundApproveResult> {
  const { data: refund, error } = await db
    .from('refunds')
    .select('id,store_order_id,amount_cents,status,provider')
    .eq('id', input.refundId)
    .maybeSingle();
  if (error || !refund || !refund.store_order_id) {
    return { ok: false, status: 404, error: 'Refund request was not found.' };
  }
  if (refund.status === 'completed') {
    return { ok: false, status: 409, error: 'This refund has already been completed.' };
  }
  if (!['requested', 'approved_provider_failed'].includes(refund.status)) {
    return { ok: false, status: 409, error: `This refund is ${refund.status} and cannot be approved.` };
  }
  const { data: order } = await db
    .from('store_orders')
    .select('id,status,total_cents,billing_provider,provider_invoice_id,provider_payment_id')
    .eq('id', refund.store_order_id)
    .maybeSingle();
  if (!order) return { ok: false, status: 404, error: 'The refunded order was not found.' };
  const amountCents = Number(refund.amount_cents);
  if (!Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > Number(order.total_cents)) {
    return { ok: false, status: 409, error: 'Refund amount does not match the order.' };
  }

  // Claim the approval so two admins cannot refund twice.
  const { data: claimed } = await db
    .from('refunds')
    .update({
      status: 'approved',
      amount_approved: amountCents / 100,
      processed_by: input.adminUserId,
      processed_at: new Date().toISOString(),
    })
    .eq('id', refund.id)
    .eq('status', refund.status)
    .select('id')
    .maybeSingle();
  if (!claimed) return { ok: false, status: 409, error: 'This refund changed while approving. Refresh and retry.' };

  try {
    let providerRefundId: string;
    if (order.billing_provider === 'paypal') {
      if (!order.provider_payment_id) throw new Error('PayPal capture ID is missing on the order.');
      const result = await refundPayPalCapture({
        captureId: order.provider_payment_id,
        amountCents,
        note: `Elevate store order ${order.id} refund`,
      });
      providerRefundId = result.providerRefundId;
    } else if (order.billing_provider === 'quickbooks') {
      providerRefundId = await refundQuickBooksStoreOrder(db, order, amountCents);
    } else {
      throw new Error(`No refund rail for provider ${order.billing_provider || 'unknown'}.`);
    }

    const completed = await db
      .from('refunds')
      .update({ status: 'completed', provider_refund_id: providerRefundId, processed_at: new Date().toISOString() })
      .eq('id', refund.id)
      .eq('status', 'approved');
    if (completed.error) throw new Error(completed.error.message);

    const totalRefunded = await refundedCents(db, order.id);
    await db
      .from('store_orders')
      .update({
        status: totalRefunded >= Number(order.total_cents) ? 'refunded' : 'partially_refunded',
        notes: `Refund ${providerRefundId} completed for ${(amountCents / 100).toFixed(2)} USD`,
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id);
    return { ok: true, refundId: refund.id, status: 'completed', providerRefundId };
  } catch (providerError) {
    const message = providerError instanceof Error ? providerError.message : 'Provider refund failed.';
    await db
      .from('refunds')
      .update({ status: 'approved_provider_failed', notes: message.slice(0, 1000) })
      .eq('id', refund.id)
      .eq('status', 'approved');
    logger.error('[store/refund] provider refund failed', providerError, { refundId: refund.id, orderId: order.id });
    return {
      ok: false,
      status: 502,
      error: `The refund was approved but the payment provider did not complete it: ${message} It is recorded for retry; the buyer has not been refunded yet.`,
    };
  }
}

async function refundQuickBooksStoreOrder(
  db: SupabaseClient,
  order: { id: string; provider_invoice_id: string | null },
  amountCents: number,
): Promise<string> {
  if (!order.provider_invoice_id) throw new Error('QuickBooks invoice ID is missing on the order.');
  const { data: invoice } = await db
    .from('billing_invoices')
    .select('provider_payload')
    .eq('provider', 'quickbooks')
    .eq('provider_invoice_id', order.provider_invoice_id)
    .maybeSingle();
  const payload = (invoice?.provider_payload ?? {}) as Record<string, any>;
  const customerId = payload.CustomerRef?.value;
  const itemRef = (Array.isArray(payload.Line) ? payload.Line : [])
    .map((line: any) => line?.SalesItemLineDetail?.ItemRef?.value)
    .find(Boolean);
  if (!customerId || !itemRef) {
    throw new Error('QuickBooks customer/item for this invoice is unavailable; refund must be issued in QuickBooks and recorded manually.');
  }
  const config = await loadQuickBooksConfig(db);
  const result = await quickBooksRequest(db, config, 'refundreceipt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      CustomerRef: { value: String(customerId) },
      PrivateNote: `Elevate store order ${order.id} refund`,
      Line: [
        {
          Amount: amountCents / 100,
          DetailType: 'SalesItemLineDetail',
          Description: `Refund for Elevate store order ${order.id}`,
          SalesItemLineDetail: { ItemRef: { value: String(itemRef) }, Qty: 1, UnitPrice: amountCents / 100 },
        },
      ],
    }),
  });
  const refundId = result?.RefundReceipt?.Id;
  if (!refundId) throw new Error('QuickBooks did not return a refund receipt ID.');
  return String(refundId);
}
