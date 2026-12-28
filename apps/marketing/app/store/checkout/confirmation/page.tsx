import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { logger } from '@/lib/logger';
import { capturePayPalStoreOrder, isPayPalDecline } from '@/lib/store/paypal-checkout';
import { finalizePayPalStoreOrder, recordStoreOrderFailure } from '@/lib/store/finalize-paypal-store-order';
import ConfirmationActions from './ConfirmationActions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Order Confirmation | Elevate Store', robots: { index: false, follow: false } };

const currency = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

const statusCopy: Record<string, { heading: string; detail: string }> = {
  paid: { heading: 'Payment confirmed — thank you', detail: 'Your order is paid. A receipt has been sent to your email; keep it as your purchase record.' },
  paid_review: { heading: 'Payment received', detail: 'Your payment is recorded and our team is verifying delivery details. Do not pay again.' },
  pending: { heading: 'Payment not confirmed yet', detail: 'If you just paid, allow a moment for confirmation and refresh this page before paying again.' },
  failed: { heading: 'Payment did not complete', detail: 'No charge was completed and nothing was fulfilled. You can retry checkout from your cart.' },
  shipped: { heading: 'Order shipped', detail: 'Your order is on its way.' },
  delivered: { heading: 'Order delivered', detail: 'Your order has been delivered.' },
  refunded: { heading: 'Order refunded', detail: 'This order has been refunded to the original payment method.' },
  partially_refunded: { heading: 'Order partially refunded', detail: 'Part of this order has been refunded to the original payment method.' },
};

/**
 * Order confirmation for account and guest buyers. Access is the order's
 * confirmation token (receipt/checkout link) or the signed-in owner —
 * never an order ID alone.
 *
 * The store's own token travels in `ct`. It must never share PayPal's
 * parameter name: PayPal appends its own `token` (the PayPal order ID) and
 * `PayerID` to the return URL, and when both were named `token` the page
 * read PayPal's value, the confirmation-token check failed, and the buyer
 * landed on "could not be verified" with the approved order never captured
 * (root cause of the stranded $8.99 order, Dec 27, 2026). Legacy receipt
 * links still carry `token`, so both parameters are read — as single
 * values or arrays — and the order is verified when ANY candidate matches
 * the stored confirmation token.
 */
export default async function OrderConfirmationPage({
  searchParams,
}: {
  searchParams: Promise<{
    order_id?: string;
    token?: string | string[];
    ct?: string | string[];
    paypal?: string;
  }>;
}) {
  const { order_id, token, ct, paypal } = await searchParams;
  const session = await createClient();
  const verified = await getVerifiedUser(session);
  const user = verified.status === 'authenticated' ? verified.user : null;

  const tokenCandidates = [ct, token]
    .flatMap((value) => (Array.isArray(value) ? value : value ? [value] : []))
    .map((value) => value.trim())
    .filter(Boolean);

  let order: any = null;
  let matchedToken: string | null = null;
  let settleError: string | null = null;
  if (order_id) {
    const db = await requireAdminClient();
    const { data } = await db
      .from('store_orders')
      .select('id,user_id,guest_name,guest_email,status,total_cents,items,billing_provider,provider_session_id,payment_failure_reason,confirmation_token,created_at,coupon_code,discount_cents')
      .eq('id', order_id)
      .maybeSingle();
    if (data) {
      matchedToken = tokenCandidates.find((candidate) => candidate === data.confirmation_token) ?? null;
      if (matchedToken || (user && data.user_id === user.id)) {
        order = data;
      }
    }

    // Capture-on-return happens HERE, server-side, the moment the verified
    // buyer lands back from PayPal — never only in a client component that
    // may never mount. The finalizer is idempotent, and the stranded-order
    // recovery sweep (lib/store/paypal-capture-recovery) is the backstop
    // for returns that never land at all.
    if (
      order &&
      paypal === 'return' &&
      order.billing_provider === 'paypal' &&
      order.provider_session_id &&
      ['pending', 'failed'].includes(order.status)
    ) {
      try {
        const capture = await capturePayPalStoreOrder(order.provider_session_id);
        const result = await finalizePayPalStoreOrder(db, capture);
        if (!result.success) {
          settleError = result.error || 'Payment could not be completed.';
          logger.error('[store/confirmation] PayPal settle did not complete', undefined, {
            orderId: order.id,
            error: settleError,
          });
        }
      } catch (captureError) {
        settleError = isPayPalDecline(captureError)
          ? 'Your PayPal payment was declined. No charge was completed and nothing was fulfilled. Try again or use another payment method.'
          : 'We could not complete your PayPal payment. No order was fulfilled. Please try again.';
        await recordStoreOrderFailure(
          db,
          order.id,
          'paypal',
          captureError instanceof Error ? captureError.message : 'PayPal capture failed.',
        );
        logger.error('[store/confirmation] PayPal capture failed', captureError, { orderId: order.id });
      }
      const { data: refreshed } = await db
        .from('store_orders')
        .select('id,user_id,guest_name,guest_email,status,total_cents,items,billing_provider,provider_session_id,payment_failure_reason,confirmation_token,created_at,coupon_code,discount_cents')
        .eq('id', order_id)
        .maybeSingle();
      if (refreshed) order = refreshed;
    }
  }

  if (!order) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-3xl font-black text-slate-950">Order confirmation</h1>
        <p role="alert" className="mt-6 rounded-xl border border-amber-300 p-5">
          This order could not be verified. Use the confirmation link from your receipt email, or sign in
          and open <Link className="font-bold underline" href="/store/orders">My purchases</Link>.
        </p>
      </main>
    );
  }

  const copy = statusCopy[order.status] ?? { heading: 'Order status under review', detail: 'Contact support with your order number if you need help.' };
  const items = Array.isArray(order.items) ? order.items : [];
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <p className="text-sm font-bold uppercase tracking-widest text-brand-red-700">Elevate Store</p>
      <h1 className="mt-2 text-3xl font-black text-slate-950">{copy.heading}</h1>
      <p className="mt-3 text-slate-700">{copy.detail}</p>
      {settleError && order.status !== 'paid' && (
        <p role="alert" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          {settleError}
        </p>
      )}
      {order.status === 'failed' && order.payment_failure_reason && (
        <p className="mt-3 text-sm text-slate-600">Reason recorded: {order.payment_failure_reason}</p>
      )}
      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5" aria-label="Order details">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold">Order {order.id}</h2>
          <strong>{currency(Number(order.total_cents))}</strong>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          Paid by {order.billing_provider === 'paypal'
            ? 'PayPal'
            : order.billing_provider === 'coupon'
              ? `coupon${order.coupon_code ? ` ${order.coupon_code}` : ''} — no card or bank charge`
              : 'QuickBooks (card or bank account)'}
          {order.guest_email ? ` · Receipt email: ${order.guest_email}` : ''}
        </p>
        <ul className="mt-4 space-y-2">
          {items.map((item: any, index: number) => (
            <li key={`${item.product_id}-${index}`} className="flex flex-wrap justify-between gap-2 border-t pt-2">
              <span>{item.name} × {item.quantity}</span>
              <span>{currency(Number(item.unit_price_cents) * Number(item.quantity))}</span>
            </li>
          ))}
          {Number(order.discount_cents || 0) > 0 && (
            <li className="flex flex-wrap justify-between gap-2 border-t pt-2 text-emerald-800">
              <span>Coupon discount{order.coupon_code ? ` (${order.coupon_code})` : ''}</span>
              <span>-{currency(Number(order.discount_cents))}</span>
            </li>
          )}
        </ul>
        {!order.user_id && order.status === 'paid' && (
          <p className="mt-4 text-sm text-slate-600">
            You checked out as a guest. This page and your receipt email are your purchase record.
            For digital access, create an account with the same email or contact support with your order number.
          </p>
        )}
      </section>
      <div className="mt-6 flex flex-wrap gap-4">
        <Link className="font-bold underline" href="/store">Continue shopping</Link>
        {order.status === 'failed' && (
          <Link className="font-bold underline" href="/store/cart">Retry checkout</Link>
        )}
        <Link className="font-bold underline" href={`/contact?topic=store-order&order=${encodeURIComponent(order.id)}`}>
          Get help with this order
        </Link>
      </div>
      {matchedToken && (
        <ConfirmationActions
          orderId={order.id}
          token={matchedToken}
          status={order.status}
          paypalReturn={paypal === 'return'}
        />
      )}
    </main>
  );
}
