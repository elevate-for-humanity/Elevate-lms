import { NextRequest, NextResponse } from 'next/server';
import { quickBooksPaymentHref } from '@/lib/store/customer-billing';
import { getImplementationPackage } from '@/lib/store/implementation-packages';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { quickBooksFailureReason } from '@/lib/integrations/quickbooks-client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type PaymentChoice = 'deposit' | 'full';

export async function POST(request: NextRequest) {
  const limited = await applyRateLimit(request, 'payment');
  if (limited) return limited;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return NextResponse.json({ error: 'Invalid checkout request.' }, { status: 400 });
  if (body.paymentChoice !== undefined && body.paymentChoice !== 'full' && body.paymentChoice !== 'deposit')
    return NextResponse.json({ error: 'Invalid payment choice.' }, { status: 400 });
  const packageId = typeof body?.packageId === 'string' ? body.packageId : '';
  const paymentChoice: PaymentChoice = body.paymentChoice === 'full' ? 'full' : 'deposit';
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
      { error: 'Name and a valid invoice email are required.' },
      { status: 400 },
    );
  if (!checkoutAttemptId)
    return NextResponse.json(
      { error: 'A valid checkout attempt ID is required.' },
      { status: 400 },
    );

  const amountCents =
    paymentChoice === 'full' ? selectedPackage.totalCents : selectedPackage.depositCents;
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
          installment_count: paymentChoice === 'deposit' ? selectedPackage.installmentCount : 0,
          installment_amount_cents:
            paymentChoice === 'deposit' ? selectedPackage.installmentCents : 0,
          installments_paid: 0,
          customer_name: buyerName,
          customer_email: buyerEmail,
          metadata: { source: 'elevate_store', delivery_window: selectedPackage.deliveryWindow },
          checkout_attempt_id: checkoutAttemptId,
        })
        .select(orderFields)
        .maybeSingle();
    // Two requests can both observe an unused attempt. The winner owns its
    // buyer and terms; the other request must recheck those before invoicing.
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

  try {
    const invoice = await createQuickBooksBillingProvider(db).createManualInvoice({
      idempotencyKey: `implementation:${pendingOrder.id}:${paymentChoice}`,
      customer: {
        externalKey: `implementation:${buyerEmail}`,
        displayName: buyerName,
        email: buyerEmail,
      },
      lines: [
        {
          canonicalKey: `implementation-${selectedPackage.id}-${paymentChoice}`,
          name: `${selectedPackage.name} — ${paymentChoice === 'full' ? 'Full Payment' : 'Deposit'}`,
          quantity: 1,
          unitAmountCents: amountCents,
        },
      ],
      dueDate: new Date().toISOString().slice(0, 10),
      memo: `Implementation order ${pendingOrder.id}`,
      fulfillment: {
        type: 'implementation_package',
        payload: {
          implementation_order_id: pendingOrder.id,
          payment_choice: paymentChoice,
          package_total_cents: selectedPackage.totalCents,
          amount_cents: amountCents,
          buyer_name: buyerName,
          buyer_email: buyerEmail,
        },
      },
    });
    const checkoutUrl = quickBooksPaymentHref(invoice.paymentUrl);
    if (!checkoutUrl)
      throw new Error('QuickBooks created the invoice but online payment links are not enabled.');
    const { error: sessionLinkError } = await db
      .from('implementation_orders')
      .update({
        billing_provider: 'quickbooks',
        provider_invoice_id: invoice.providerInvoiceId,
        customer_name: buyerName,
        customer_email: buyerEmail,
        updated_at: new Date().toISOString(),
      })
      .eq('id', pendingOrder.id)
      .eq('status', 'pending');
    if (sessionLinkError) {
      logger.warn(
        '[implementation/checkout] QuickBooks invoice link will be reconciled by webhook',
        {
          orderId: pendingOrder.id,
          providerInvoiceId: invoice.providerInvoiceId,
          error: sessionLinkError.message,
        },
      );
    }
    return NextResponse.json({
      checkoutUrl,
      invoiceId: invoice.providerInvoiceId,
    });
  } catch (error) {
    await db
      .from('implementation_orders')
      .update({ status: 'payment_failed', updated_at: new Date().toISOString() })
      .eq('id', pendingOrder.id)
      .eq('status', 'pending');
    // Surface the provider's non-sensitive failure reason alongside the
    // buyer-facing message: a bare "try again" hid a broken QuickBooks
    // connection behind three identical deposit failures with no way to
    // tell a transient error from a configuration outage.
    const reason = quickBooksFailureReason(error);
    logger.error('[implementation/checkout] QuickBooks invoice creation failed', error, {
      orderId: pendingOrder.id,
      reason,
    });
    return NextResponse.json(
      {
        error: 'Unable to start secure checkout. Please try again.',
        code: 'quickbooks_unavailable',
        reason,
        retryable: true,
      },
      { status: 500 },
    );
  }
}
