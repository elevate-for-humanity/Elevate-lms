import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { sendEmail } from '@/lib/email/sendgrid';
import { logger } from '@/lib/logger';

type ReceiptItem = { name: string; quantity: number; unit_price_cents: number };

const currency = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Send the paid-order receipt exactly once. The receipt_sent_at claim is the
 * idempotency boundary: capture return, PayPal webhook and QuickBooks
 * fulfillment can all race, only the claim winner emails the buyer. A failed
 * send releases the claim so a later retry can deliver it.
 */
export async function sendStoreOrderReceipt(
  db: SupabaseClient,
  orderId: string,
): Promise<{ sent: boolean; alreadySent?: boolean; error?: string }> {
  const { data: order, error } = await db
    .from('store_orders')
    .select('id,user_id,guest_name,guest_email,status,total_cents,items,confirmation_token,receipt_sent_at')
    .eq('id', orderId)
    .maybeSingle();
  if (error || !order) return { sent: false, error: 'Order was not found for receipt.' };
  if (!['paid', 'shipped', 'delivered', 'paid_review'].includes(order.status)) {
    return { sent: false, error: 'Order is not paid; no receipt sent.' };
  }
  if (order.receipt_sent_at) return { sent: false, alreadySent: true };

  let email = typeof order.guest_email === 'string' ? order.guest_email : null;
  let name = typeof order.guest_name === 'string' ? order.guest_name : null;
  if (!email && order.user_id) {
    const { data: profile } = await db
      .from('profiles')
      .select('email,full_name')
      .eq('id', order.user_id)
      .maybeSingle();
    email = profile?.email || null;
    name = name || profile?.full_name || null;
  }
  if (!email) return { sent: false, error: 'No buyer email on the order; receipt not sent.' };

  const claimedAt = new Date().toISOString();
  const { data: claimed, error: claimError } = await db
    .from('store_orders')
    .update({ receipt_sent_at: claimedAt, updated_at: claimedAt })
    .eq('id', orderId)
    .is('receipt_sent_at', null)
    .select('id')
    .maybeSingle();
  if (claimError) return { sent: false, error: claimError.message };
  if (!claimed) return { sent: false, alreadySent: true };

  const items = (Array.isArray(order.items) ? order.items : []) as ReceiptItem[];
  const origin = (process.env.NEXT_PUBLIC_STORE_URL || 'https://store.elevateforhumanity.org').replace(/\/$/, '');
  const confirmationUrl = order.confirmation_token
    ? `${origin}/store/checkout/confirmation?order_id=${encodeURIComponent(order.id)}&token=${encodeURIComponent(order.confirmation_token)}`
    : `${origin}/store/orders?order_id=${encodeURIComponent(order.id)}`;
  const lines = items.map(
    (item) => `${item.name} x ${item.quantity} — ${currency(Number(item.unit_price_cents) * Number(item.quantity))}`,
  );
  const total = currency(Number(order.total_cents));
  const result = await sendEmail({
    to: email,
    subject: `Your Elevate store receipt — order ${order.id}`,
    text: [
      `Thank you${name ? `, ${name}` : ''}. Your payment is confirmed.`,
      '',
      ...lines,
      '',
      `Total paid: ${total}`,
      `Order: ${order.id}`,
      `View your order confirmation: ${confirmationUrl}`,
      '',
      'Keep this email as your receipt. To request a refund, open the confirmation link above.',
    ].join('\n'),
    html: [
      `<p>Thank you${name ? `, ${escapeHtml(name)}` : ''}. Your payment is confirmed.</p>`,
      '<ul>',
      ...lines.map((line) => `<li>${escapeHtml(line)}</li>`),
      '</ul>',
      `<p><strong>Total paid: ${total}</strong></p>`,
      `<p>Order: ${escapeHtml(order.id)}</p>`,
      `<p><a href="${confirmationUrl}">View your order confirmation</a></p>`,
      '<p>Keep this email as your receipt. To request a refund, open the confirmation link above.</p>',
    ].join(''),
  });
  if (!result.success) {
    await db
      .from('store_orders')
      .update({ receipt_sent_at: null, updated_at: new Date().toISOString() })
      .eq('id', orderId)
      .eq('receipt_sent_at', claimedAt);
    logger.error('[store/receipt] receipt email failed', undefined, { orderId, error: result.error });
    return { sent: false, error: result.error || 'Receipt email failed.' };
  }
  return { sent: true };
}
