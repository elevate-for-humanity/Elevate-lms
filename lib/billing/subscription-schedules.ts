import 'server-only';
import { nextInvoiceDate, type BillingCadence } from './schedule';

/**
 * Recurring schedules for subscription items bought through the store cart
 * (e.g. Monthly / Community plans sold as products). Platform plans and
 * add-ons already get ONE combined schedule from the
 * schedule_paid_store_subscription RPC (plan + add-ons in a single renewal
 * invoice — separate add-on schedules would double-bill), and cleaning
 * membership gets its schedule inside cleaning_activate_membership. This
 * module covers the remaining gap: subscription cart items, whose paid
 * store order previously created no schedule at all.
 *
 * Renewal invoices generated from these schedules carry
 * fulfillment_type='store_subscription_renewal' so a verified renewal
 * payment re-grants the product entitlement (see lib/billing/fulfillment).
 */
export function subscriptionCadence(product: { recurring_interval?: string | null }): BillingCadence {
  return product.recurring_interval === 'year' ? 'annual' : 'monthly';
}

export function isSubscriptionProduct(product: {
  billing_type?: string | null;
  type?: string | null;
}): boolean {
  return product.billing_type === 'subscription' || product.type === 'subscription';
}

export async function ensureStoreOrderSubscriptionSchedules(
  db: any,
  billingInvoiceId: string,
): Promise<{ schedules: number; skipped: number }> {
  const invoiceResult = await db
    .from('billing_invoices')
    .select('id,status,paid_at,customer_email,fulfillment_type,fulfillment_payload')
    .eq('id', billingInvoiceId)
    .maybeSingle();
  if (invoiceResult.error || !invoiceResult.data) throw new Error('Paid store invoice could not be loaded for scheduling.');
  const invoice = invoiceResult.data;
  if (invoice.status !== 'paid' || !invoice.paid_at || invoice.fulfillment_type !== 'store_order')
    return { schedules: 0, skipped: 0 };
  const orderId = invoice.fulfillment_payload?.store_order_id;
  if (!orderId) return { schedules: 0, skipped: 0 };

  const orderResult = await db
    .from('store_orders')
    .select('id,user_id,items,status')
    .eq('id', orderId)
    .maybeSingle();
  if (orderResult.error || !orderResult.data) throw new Error('Paid store order could not be loaded for scheduling.');
  const order = orderResult.data;
  const items = Array.isArray(order.items) ? order.items : [];
  if (!items.length) return { schedules: 0, skipped: 0 };

  const productIds = [...new Set(items.map((item: any) => item.product_id).filter(Boolean))];
  const productsResult = await db
    .from('products')
    .select('id,slug,name,billing_type,type,recurring_interval')
    .in('id', productIds);
  if (productsResult.error) throw new Error('Store products could not be loaded for scheduling.');
  const products = new Map<string, any>((productsResult.data || []).map((row: any) => [row.id, row]));

  const buyerKey = order.user_id ? `user:${order.user_id}` : `guest:${String(invoice.customer_email).toLowerCase()}`;
  const paidDate = String(invoice.paid_at).slice(0, 10);
  let schedules = 0; let skipped = 0;

  for (const item of items) {
    const product = products.get(item.product_id);
    const snapshotSubscription = item.billing_type === 'subscription' || item.type === 'subscription';
    if (!product || (!isSubscriptionProduct(product) && !snapshotSubscription)) { skipped += 1; continue; }
    const cadence = subscriptionCadence(product.recurring_interval ? product : item);
    const amountCents = Number(item.unit_price_cents) * Number(item.quantity || 1);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) { skipped += 1; continue; }
    const canonicalKey = `store-subscription-${product.slug}`;
    const row = {
      customer_external_key: buyerKey,
      customer_name: invoice.customer_email,
      customer_email: invoice.customer_email,
      canonical_product_key: canonicalKey,
      product_name: product.name || item.name,
      product_description: `${cadence} store subscription renewal for ${product.name || item.name}. Access renews after payment is verified.`,
      provider: 'quickbooks',
      amount_cents: amountCents,
      cadence,
      next_invoice_date: nextInvoiceDate(paidDate, cadence),
      status: 'active',
      collection_mode: 'manual_invoice',
      collection_provider: 'none',
      provider_status: 'not_configured',
      fulfillment_type: 'store_subscription_renewal',
      fulfillment_payload: {
        user_id: order.user_id ?? null,
        product_id: product.id,
        slug: product.slug,
        name: product.name || item.name,
        quantity: Number(item.quantity || 1),
        amount_cents: amountCents,
        cadence,
      },
      store_checkout_invoice_id: invoice.id,
      updated_at: new Date().toISOString(),
    };

    const existingResult = await db
      .from('billing_schedules')
      .select('id,status,store_checkout_invoice_id,updated_at,next_invoice_date')
      .eq('provider', 'quickbooks')
      .eq('customer_external_key', buyerKey)
      .eq('canonical_product_key', canonicalKey)
      .maybeSingle();
    if (existingResult.error) throw new Error('Existing subscription schedule could not be verified.');
    const existing = existingResult.data;
    if (existing) {
      // Replay of the same paid checkout, or a cancellation the buyer made
      // after this invoice was issued, must never resurrect billing.
      if (existing.store_checkout_invoice_id === invoice.id) { schedules += 1; continue; }
      if (existing.status === 'canceled' && existing.updated_at && invoice.paid_at <= existing.updated_at) { skipped += 1; continue; }
      if (existing.status === 'paused') { skipped += 1; continue; }
      const saved = await db.from('billing_schedules')
        .update({ ...row, next_invoice_date: existing.next_invoice_date > row.next_invoice_date ? existing.next_invoice_date : row.next_invoice_date })
        .eq('id', existing.id).select('id').maybeSingle();
      if (saved.error || !saved.data) throw new Error('Subscription schedule could not be updated.');
      schedules += 1;
      continue;
    }
    const inserted = await db.from('billing_schedules').insert(row).select('id').maybeSingle();
    if (inserted.error || !inserted.data) throw new Error('Subscription schedule could not be created.');
    schedules += 1;
  }
  return { schedules, skipped };
}
