import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { getPublicOrigin } from '@/lib/routing/public-origin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Input = z.object({
  email: z
    .string()
    .trim()
    .email()
    .transform((value) => value.toLowerCase()),
  customerName: z.string().trim().min(1).max(160),
  checkoutAttemptId: z.string().uuid(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ offerId: string }> },
) {
  const rateLimited = await applyRateLimit(request, 'contact');
  if (rateLimited) return rateLimited;
  const body = await request.json().catch(() => null);
  try {
    assertFullPaymentOnly(body);
  } catch (error) {
    if (error instanceof FullPaymentRequiredError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  const parsed = Input.safeParse(body);
  if (!parsed.success)
    return NextResponse.json(
      { error: 'Name, receipt email, and checkout attempt ID are required.' },
      { status: 400 },
    );
  const { offerId } = await params;
  const db = await requireAdminClient();
  const { data: offer, error } = await db
    .from('tenant_offers')
    .select('*')
    .eq('id', offerId)
    .eq('active', true)
    .maybeSingle();
  if (error || !offer) return NextResponse.json({ error: 'Offer not found.' }, { status: 404 });
  if (String(offer.currency || 'usd').toLowerCase() !== 'usd')
    return NextResponse.json(
      { error: 'PayPal checkout currently supports USD offers.' },
      { status: 409 },
    );
  const { data: existing } = await db
    .from('tenant_orders')
    .select('id,offer_id')
    .eq('checkout_attempt_id', parsed.data.checkoutAttemptId)
    .maybeSingle();
  if (existing && existing.offer_id !== offer.id)
    return NextResponse.json(
      { error: 'This checkout attempt belongs to another offer.' },
      { status: 409 },
    );
  const orderId = existing?.id || crypto.randomUUID();
  if (!existing) {
    const inserted = await db.from('tenant_orders').insert({
      id: orderId,
      tenant_id: offer.tenant_id,
      offer_id: offer.id,
      customer_email: parsed.data.email,
      amount_total: offer.amount_cents,
      currency: 'usd',
      status: 'pending',
      billing_provider: 'paypal',
      checkout_attempt_id: parsed.data.checkoutAttemptId,
      metadata: {
        pricing_type: offer.pricing_type,
        billing_interval: offer.billing_interval,
        merchant_of_record: 'elevate',
      },
    });
    if (inserted.error)
      return NextResponse.json({ error: 'Unable to prepare this order.' }, { status: 500 });
  }
  const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
  try {
    const payment = await createFullPaymentOrder({
      db,
      surface: 'tenant_offer',
      referenceId: `tenant-offer:${orderId}`,
      checkoutAttemptId: parsed.data.checkoutAttemptId,
      customerExternalKey: `tenant-offer-buyer:${parsed.data.email}`,
      customerEmail: parsed.data.email,
      fulfillmentType: 'tenant_offer',
      fulfillmentPayload: {
        tenant_order_id: orderId,
        tenant_id: offer.tenant_id,
        offer_id: offer.id,
        provider_id: offer.tenant_id,
        customer_email: parsed.data.email,
        amount_cents: offer.amount_cents,
        platform_fee_bps: offer.platform_fee_bps || 0,
        pricing_type: offer.pricing_type,
        billing_interval: offer.billing_interval,
      },
      description: offer.name,
      lines: [
        {
          name: offer.name,
          quantity: 1,
          unitAmountCents: offer.amount_cents,
        },
      ],
      returnUrl: `${publicOrigin}/checkout/paypal/return?reference=${encodeURIComponent(`tenant-offer:${orderId}`)}`,
      cancelUrl: `${publicOrigin}/store?payment=cancelled`,
      idempotencyKey: `tenant-offer-full-payment:${orderId}`,
    });
    await db
      .from('tenant_orders')
      .update({
        billing_provider: 'paypal',
        provider_invoice_id: payment.providerSessionId,
        status: 'pending',
        updated_at: new Date().toISOString(),
      })
      .eq('id', orderId);
    // Recurring billing is created only after the first full payment is
    // verified. Never activate a schedule while the order is still pending.
    return NextResponse.json({
      checkoutUrl: payment.checkoutUrl,
      providerSessionId: payment.providerSessionId,
      provider: 'paypal',
      orderId,
      amountCents: payment.totalCents,
    });
  } catch (cause) {
    await db
      .from('tenant_orders')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('id', orderId)
      .eq('status', 'pending');
    logger.error('Offer checkout failed', {
      error: cause instanceof Error ? cause.message : String(cause),
    });
    return NextResponse.json(
      { error: 'Could not create checkout.' },
      { status: 502 },
    );
  }
}
