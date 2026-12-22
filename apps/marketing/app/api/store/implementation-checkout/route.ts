import { NextRequest, NextResponse } from 'next/server';
import { getImplementationPackage } from '@/lib/store/implementation-packages';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
import { getPublicOrigin } from '@/lib/routing/public-origin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type PaymentChoice = 'full';

export async function POST(request: NextRequest) {
  const limited = await applyRateLimit(request, 'payment');
  if (limited) return limited;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return NextResponse.json({ error: 'Invalid checkout request.' }, { status: 400 });
  try {
    assertFullPaymentOnly(body);
  } catch (error) {
    if (error instanceof FullPaymentRequiredError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  if (body.paymentChoice !== undefined && body.paymentChoice !== 'full')
    return NextResponse.json({ error: 'Full payment is required at checkout.' }, { status: 400 });
  const packageId = typeof body?.packageId === 'string' ? body.packageId : '';
  const paymentChoice: PaymentChoice = 'full';
  const selectedPackage = getImplementationPackage(packageId);
  if (!selectedPackage) {
    return NextResponse.json({ error: 'Invalid standalone platform package.' }, { status: 400 });
  }
  const buyerName = typeof body.buyerName === 'string' ? body.buyerName.trim() : '';
  const buyerEmail =
    typeof body.buyerEmail === 'string' ? body.buyerEmail.trim().toLowerCase() : '';
  const checkoutAttemptId =
    typeof body.checkoutAttemptId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.checkoutAttemptId)
      ? body.checkoutAttemptId
      : null;
  if (!buyerName || buyerName.length > 160 || buyerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail))
    return NextResponse.json(
      { error: 'Name and a valid receipt email are required.' },
      { status: 400 },
    );
  if (!checkoutAttemptId)
    return NextResponse.json(
      { error: 'A valid checkout attempt ID is required.' },
      { status: 400 },
    );

  const amountCents = selectedPackage.totalCents;
  let db;
  try {
    db = await requireAdminClient();
  } catch {
    return NextResponse.json(
      { error: 'Order service is temporarily unavailable.' },
      { status: 503 },
    );
  }

  const orderFields = 'id,package_id,payment_choice,customer_email,status,provider_invoice_id,checkout_amount_cents,package_total_cents';
  const lookupAttempt = () => db
    .from('implementation_orders')
    .select(orderFields)
    .eq('checkout_attempt_id', checkoutAttemptId)
    .maybeSingle();
  let priorOrder = await lookupAttempt();
  if (priorOrder.error)
    return NextResponse.json({ error: 'Unable to verify this checkout attempt.' }, { status: 500 });
  if (!priorOrder.data) {
    const inserted = await db.from('implementation_orders')
        .insert({
          package_id: selectedPackage.id,
          package_name: selectedPackage.name,
          payment_choice: paymentChoice,
          status: 'pending',
          package_total_cents: selectedPackage.totalCents,
          checkout_amount_cents: amountCents,
          amount_paid_cents: 0,
          balance_due_cents: selectedPackage.totalCents,
          installment_count: 0,
          installment_amount_cents: 0,
          installments_paid: 0,
          customer_name: buyerName,
          customer_email: buyerEmail,
          metadata: { source: 'elevate_store', delivery_window: selectedPackage.deliveryWindow },
          checkout_attempt_id: checkoutAttemptId,
        })
        .select(orderFields)
        .maybeSingle();
    // Two requests can both observe an unused attempt. The winner owns its
    // buyer and terms; the other request must recheck those before payment.
    if (inserted.error && inserted.error.code !== '23505') {
      logger.error('[implementation/checkout] pending order insert failed', inserted.error, { packageId, paymentChoice });
      return NextResponse.json({ error: 'Unable to prepare your order.' }, { status: 500 });
    }
    priorOrder = inserted.error ? await lookupAttempt() : inserted;
    if (priorOrder.error || !priorOrder.data)
      return NextResponse.json({ error: 'Unable to verify this checkout attempt.' }, { status: 500 });
  }
  const pendingOrder = priorOrder.data;
  if (pendingOrder.package_id !== selectedPackage.id || pendingOrder.payment_choice !== paymentChoice ||
      (pendingOrder.customer_email != null && pendingOrder.customer_email.trim().toLowerCase() !== buyerEmail))
    return NextResponse.json({ error: 'This checkout attempt belongs to a different purchase.' }, { status: 409 });

  // Legacy checkout persisted buyer contact only after issuing the invoice. An
  // existing invoice is authoritative even if linking it to the order timed out.
  if (pendingOrder.customer_email == null) {
    if (!['pending', 'payment_failed'].includes(pendingOrder.status) ||
        Number(pendingOrder.checkout_amount_cents) !== amountCents ||
        Number(pendingOrder.package_total_cents) !== selectedPackage.totalCents)
      return NextResponse.json({ error: 'This checkout attempt needs staff review.' }, { status: 409 });

    const { data: issued, error } = await db.from('billing_invoices')
      .select('provider,provider_invoice_id,customer_external_key,customer_email,total_cents,fulfillment_type,fulfillment_payload')
      .eq('idempotency_key', `implementation:${pendingOrder.id}:${paymentChoice}`).maybeSingle();
    if (error) return NextResponse.json({ error: 'Unable to verify this checkout attempt.' }, { status: 503 });
    if ((pendingOrder.provider_invoice_id && pendingOrder.provider_invoice_id !== issued?.provider_invoice_id) ||
        (issued && (issued.provider !== 'quickbooks' || issued.customer_external_key !== `implementation:${buyerEmail}` ||
          issued.customer_email?.trim().toLowerCase() !== buyerEmail || Number(issued.total_cents) !== amountCents ||
          issued.fulfillment_type !== 'implementation_package' ||
          issued.fulfillment_payload?.implementation_order_id !== pendingOrder.id ||
          issued.fulfillment_payload?.payment_choice !== paymentChoice)))
      return NextResponse.json({ error: 'This checkout attempt belongs to a different purchase.' }, { status: 409 });
    if (issued)
      return NextResponse.json({ error: 'A prior invoice is attached to this order and must be reconciled before a new payment attempt.' }, { status: 409 });

    const bound = await db.from('implementation_orders')
      .update({ customer_name: buyerName, customer_email: buyerEmail })
      .eq('id', pendingOrder.id).eq('checkout_attempt_id', checkoutAttemptId)
      .eq('status', pendingOrder.status).is('customer_email', null).select('id').maybeSingle();
    if (bound.error || !bound.data)
      return NextResponse.json({ error: 'The order changed. Retry to check its current status.' }, { status: 409 });
  }

  if (pendingOrder.status === 'payment_failed') {
    const reset = await db.from('implementation_orders')
      .update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', pendingOrder.id).eq('status', 'payment_failed').select('id').maybeSingle();
    if (reset.error || !reset.data)
      return NextResponse.json({ error: 'The order changed. Retry to check its current status.' }, { status: 409 });
  } else if (pendingOrder.status !== 'pending') {
    return NextResponse.json({ error: 'This order is already closed for checkout.' }, { status: 409 });
  }

  const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
  try {
    const payment = await createFullPaymentOrder({
      db,
      surface: 'implementation_package',
      referenceId: `implementation:${pendingOrder.id}`,
      checkoutAttemptId,
      customerExternalKey: `implementation:${buyerEmail}`,
      customerEmail: buyerEmail,
      fulfillmentType: 'implementation_package',
      fulfillmentPayload: {
        implementation_order_id: pendingOrder.id,
        payment_choice: 'full',
        package_total_cents: selectedPackage.totalCents,
        buyer_name: buyerName,
        buyer_email: buyerEmail,
      },
      description: `${selectedPackage.name} — Full Payment`,
      lines: [
        {
          name: `${selectedPackage.name} — Full Payment`,
          quantity: 1,
          unitAmountCents: amountCents,
        },
      ],
      returnUrl: `${publicOrigin}/checkout/paypal/return?reference=${encodeURIComponent(`implementation:${pendingOrder.id}`)}`,
      cancelUrl: `${publicOrigin}/store/implementation?payment=cancelled`,
      idempotencyKey: `implementation-full-payment:${pendingOrder.id}`,
    });
    const { error: sessionLinkError } = await db
      .from('implementation_orders')
      .update({
        billing_provider: 'paypal',
        provider_invoice_id: payment.providerSessionId,
        customer_name: buyerName,
        customer_email: buyerEmail,
        updated_at: new Date().toISOString(),
      })
      .eq('id', pendingOrder.id)
      .eq('status', 'pending');
    if (sessionLinkError) {
      logger.warn('[implementation/checkout] PayPal session link could not be saved', {
        orderId: pendingOrder.id,
        providerSessionId: payment.providerSessionId,
        error: sessionLinkError.message,
      });
    }
    return NextResponse.json({
      checkoutUrl: payment.checkoutUrl,
      providerSessionId: payment.providerSessionId,
      provider: 'paypal',
      amountCents: payment.totalCents,
    });
  } catch (error) {
    await db
      .from('implementation_orders')
      .update({ status: 'payment_failed', updated_at: new Date().toISOString() })
      .eq('id', pendingOrder.id)
      .eq('status', 'pending');
    logger.error('[implementation/checkout] full payment creation failed', error, {
      orderId: pendingOrder.id,
    });
    return NextResponse.json(
      {
        error: 'Unable to start secure checkout. Please try again.',
        code: 'payment_unavailable',
        retryable: true,
      },
      { status: 500 },
    );
  }
}
