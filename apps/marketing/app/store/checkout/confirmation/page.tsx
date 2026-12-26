import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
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
 */
export default async function OrderConfirmationPage({
  searchParams,
}: {
  searchParams: Promise<{ order_id?: string; token?: string; paypal?: string }>;
}) {
  const { order_id, token, paypal } = await searchParams;
  const session = await createClient();
  const verified = await getVerifiedUser(session);
  const user = verified.status === 'authenticated' ? verified.user : null;

  let order: any = null;
  if (order_id) {
    const db = await requireAdminClient();
    const { data } = await db
      .from('store_orders')
      .select('id,user_id,guest_name,guest_email,status,total_cents,items,billing_provider,payment_failure_reason,confirmation_token,created_at,coupon_code,discount_cents')
      .eq('id', order_id)
      .maybeSingle();
    if (data && ((token && data.confirmation_token === token) || (user && data.user_id === user.id))) {
      order = data;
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
      {token && (
        <ConfirmationActions
          orderId={order.id}
          token={token}
          status={order.status}
          paypalReturn={paypal === 'return'}
        />
      )}
    </main>
  );
}
