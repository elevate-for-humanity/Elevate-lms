import { NextRequest, NextResponse } from 'next/server';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
import { getPublicOrigin } from '@/lib/routing/public-origin';
import { requireAdminClient } from '@/lib/supabase/admin';
import { readCartShippingAddress } from '@/lib/store/shipping-address';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UNIT_PRICE_CENTS = 2499;

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  try {
    assertFullPaymentOnly(body);
  } catch (error) {
    if (error instanceof FullPaymentRequiredError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  const quantity = Number(body?.quantity ?? 1);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const checkoutAttemptId = typeof body?.checkoutAttemptId === 'string' ? body.checkoutAttemptId : '';
  const shippingAddress = readCartShippingAddress(body?.shippingAddress);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
    return NextResponse.json({ error: 'Choose a quantity between 1 and 10.' }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[0-9a-f-]{36}$/i.test(checkoutAttemptId) || !shippingAddress) {
    return NextResponse.json({ error: 'Enter a valid receipt email, shipping address, and checkout attempt.' }, { status: 400 });
  }
  const db = await requireAdminClient();
  const referenceId = `meri-gold-round:${checkoutAttemptId}`;
  const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
  try {
    const payment = await createFullPaymentOrder({
      db,
      surface: 'meri_gold_round_product',
      referenceId,
      checkoutAttemptId,
      customerExternalKey: `meri-gold-round:${email}`,
      customerEmail: email,
      fulfillmentType: 'meri_gold_round_product',
      fulfillmentPayload: {
        buyer_email: email,
        shipping_address: shippingAddress,
        quantity,
        unit_price_cents: UNIT_PRICE_CENTS,
      },
      description: 'Meri-Go-Round product',
      lines: [
        {
          name: 'Meri-Go-Round product',
          quantity,
          unitAmountCents: UNIT_PRICE_CENTS,
        },
      ],
      returnUrl: `${publicOrigin}/checkout/paypal/return?reference=${encodeURIComponent(referenceId)}`,
      cancelUrl: `${publicOrigin}/meri-gold-round?payment=cancelled`,
      idempotencyKey: `meri-gold-round-full-payment:${referenceId}`,
    });
    return NextResponse.json({
      checkoutUrl: payment.checkoutUrl,
      providerSessionId: payment.providerSessionId,
      provider: 'paypal',
      amountCents: payment.totalCents,
    });
  } catch {
    return NextResponse.json(
      { error: 'Checkout could not be started. Please try again.' },
      { status: 503 },
    );
  }
}
