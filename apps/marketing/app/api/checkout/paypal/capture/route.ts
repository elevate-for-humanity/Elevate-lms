import { NextRequest, NextResponse } from 'next/server';
import { processBillingFulfillmentJobs } from '@/lib/billing/handlers/process-billing-fulfillment';
import { requireAdminClient } from '@/lib/supabase/admin';
import { capturePayPalStoreOrder } from '@/lib/store/paypal-checkout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Capture a full payment and enqueue fulfillment only after amount verification. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const referenceId = typeof body?.referenceId === 'string' ? body.referenceId.trim() : '';
  const paypalOrderId = typeof body?.paypalOrderId === 'string' ? body.paypalOrderId.trim() : '';
  if (!referenceId || !paypalOrderId)
    return NextResponse.json({ error: 'Reference and PayPal order are required.' }, { status: 400 });

  const db: any = await requireAdminClient();
  const { data: session, error: sessionError } = await db
    .from('full_payment_checkout_sessions')
    .select('*')
    .eq('reference_id', referenceId)
    .maybeSingle();
  if (sessionError || !session || session.provider_session_id !== paypalOrderId)
    return NextResponse.json({ error: 'Checkout session could not be verified.' }, { status: 404 });
  if (session.status === 'paid' && session.provider_payment_id)
    return NextResponse.json({ ok: true, referenceId, status: 'paid', alreadyFinalized: true });
  if (session.status !== 'pending')
    return NextResponse.json({ error: 'This checkout is no longer awaiting payment.' }, { status: 409 });

  const capture = await capturePayPalStoreOrder(paypalOrderId);
  if (capture.customId !== referenceId || capture.status !== 'COMPLETED' || !capture.captureId)
    return NextResponse.json({ error: 'PayPal payment is not confirmed for this checkout.' }, { status: 409 });
  if ((capture.currency || '').toUpperCase() !== 'USD' || capture.amountCents !== Number(session.amount_cents))
    return NextResponse.json({ error: 'Captured amount does not match the checkout.' }, { status: 409 });

  const paidAt = new Date().toISOString();
  const payload = session.fulfillment_payload || {};
  const invoiceKey = session.fulfillment_type === 'implementation_package'
    ? `implementation:${payload.implementation_order_id}:full`
    : `paypal-full-payment:${referenceId}`;
  let invoice = await db.from('billing_invoices').select('id,status,total_cents,fulfillment_payload')
    .eq('idempotency_key', invoiceKey).maybeSingle();
  if (invoice.error) return NextResponse.json({ error: 'Payment receipt could not be checked.' }, { status: 503 });
  if (!invoice.data) {
    invoice = await db.from('billing_invoices').insert({
      provider: 'paypal',
      provider_invoice_id: paypalOrderId,
      idempotency_key: invoiceKey,
      customer_external_key: session.customer_external_key,
      customer_email: session.customer_email,
      total_cents: session.amount_cents,
      currency: 'USD',
      status: 'paid',
      paid_at: paidAt,
      provider_payload: { paypalOrderId, captureId: capture.captureId },
      fulfillment_type: session.fulfillment_type,
      fulfillment_payload: {
        ...payload,
        provider_session_id: paypalOrderId,
        amount_cents: Number(session.amount_cents),
        billing_provider: 'paypal',
        provider_payment_id: capture.captureId,
      },
    }).select('id,status,total_cents,fulfillment_payload').single();
  }
  if (invoice.error || !invoice.data || Number(invoice.data.total_cents) !== Number(session.amount_cents))
    return NextResponse.json({ error: 'Payment receipt could not be recorded.' }, { status: 503 });

  const queued = await db.from('billing_fulfillment_jobs').upsert({
    billing_invoice_id: invoice.data.id,
    fulfillment_type: session.fulfillment_type,
    payload: invoice.data.fulfillment_payload || session.fulfillment_payload,
    status: 'pending',
    attempts: 0,
  }, { onConflict: 'billing_invoice_id', ignoreDuplicates: true });
  if (queued.error)
    return NextResponse.json({ error: 'Payment is confirmed and queued for reconciliation.' }, { status: 202 });

  const saved = await db.from('full_payment_checkout_sessions').update({
    status: 'paid',
    provider_payment_id: capture.captureId,
    paid_at: paidAt,
    updated_at: paidAt,
  }).eq('id', session.id).eq('status', 'pending').select('id').maybeSingle();
  if (saved.error || !saved.data)
    return NextResponse.json({ error: 'Payment is confirmed and queued for reconciliation.' }, { status: 202 });

  const delivered = await processBillingFulfillmentJobs(db, 10, [invoice.data.id]);
  if (delivered.failed)
    return NextResponse.json({ ok: true, referenceId, status: 'paid_fulfillment_pending' }, { status: 202 });
  return NextResponse.json({ ok: true, referenceId, status: 'paid' });
}
