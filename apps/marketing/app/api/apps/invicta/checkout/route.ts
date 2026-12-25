import { isInvictaPlayRequest } from '@/lib/invicta/play-distribution';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getPublicOrigin } from '@/lib/routing/public-origin';
import { extractRequestMetadata } from '@/lib/legal/recordAgreementAcceptance';
import { getInvictaPlan, INVICTA_APP_SLUG } from '@/lib/invicta/plans';
import {
  invictaAddendumReference,
  invictaAgreementReference,
  recordInvictaAddendumAcceptance,
  recordInvictaAgreementAcceptance,
} from '@/lib/invicta/agreement';
import { INVICTA_PURCHASE_DISCLOSURE, INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Invicta subscription checkout. The plan and its price come from the
 * DB catalog (subscription_plans) — never from the request and never
 * from a code-side price list. The buyer must accept the Invicta User
 * Agreement in this request; the acceptance is recorded through the
 * clickwrap ledger BEFORE the payment session is created, so no payment
 * can complete without a recorded acceptance. Delivery rides the proven
 * individual_app_subscription machinery: the verified paid invoice
 * activates the subscription (apply_paid_individual_app_subscription),
 * the QuickBooks schedule bills renewals through the recurring sweep,
 * and the plan's monthly credits are granted against the same invoice.
 */
export async function POST(request: NextRequest) {
  if(isInvictaPlayRequest(request.headers))return NextResponse.json({error:'Purchases and trial activation are unavailable in the Android app.'},{status:403});
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user?.id || !user.email)
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  try {
    assertFullPaymentOnly(body);
  } catch (error) {
    if (error instanceof FullPaymentRequiredError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  const planSlug = typeof body.plan === 'string' ? body.plan : '';
  if (body.agreementAccepted !== true) {
    return NextResponse.json(
      {
        error:
          'Accept the Invicta User Agreement to subscribe. Invicta purchases are non-refundable under the Invicta Refund Policy.',
        ...invictaAgreementReference(),
        refundPolicyUrl: INVICTA_REFUND_POLICY_URL,
      },
      { status: 400 },
    );
  }
  if (body.addendumAccepted !== true) {
    return NextResponse.json(
      {
        error:
          'Accept the Invicta User Agreement Addendum to subscribe. The addendum covers the grades of site, credit ceilings and automatic upgrades, business use, and lost work.',
        ...invictaAddendumReference(),
      },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();
  const plan = await getInvictaPlan(db, planSlug).catch(() => null);
  if (!plan)
    return NextResponse.json({ error: 'Invalid Invicta plan' }, { status: 400 });

  const { data: profile } = await db
    .from('profiles')
    .select('full_name, role')
    .eq('id', user.id)
    .maybeSingle();
  const { ipAddress, userAgent } = extractRequestMetadata(request.headers);
  const acceptance = await recordInvictaAgreementAcceptance(db, {
    userId: user.id,
    userEmail: user.email,
    userRole: profile?.role || 'customer',
    signerName:
      (typeof body.signerName === 'string' && body.signerName.trim()) ||
      profile?.full_name ||
      String(user.user_metadata?.full_name || user.email.split('@')[0]),
    ipAddress,
    userAgent,
    context: 'invicta_checkout',
  });
  if (!acceptance.success) {
    return NextResponse.json(
      { error: 'Your Invicta User Agreement acceptance could not be recorded. No payment was started.' },
      { status: 500 },
    );
  }
  const addendumAcceptance = await recordInvictaAddendumAcceptance(db, {
    userId: user.id,
    userEmail: user.email,
    userRole: profile?.role || 'customer',
    signerName:
      (typeof body.signerName === 'string' && body.signerName.trim()) ||
      profile?.full_name ||
      String(user.user_metadata?.full_name || user.email.split('@')[0]),
    ipAddress,
    userAgent,
    context: 'invicta_checkout',
  });
  if (!addendumAcceptance.success) {
    return NextResponse.json(
      { error: 'Your Invicta User Agreement Addendum acceptance could not be recorded. No payment was started.' },
      { status: 500 },
    );
  }

  const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
  const amountCents = plan.priceCents;
  const referenceId = `individual-app:${user.id}:${INVICTA_APP_SLUG}:${plan.slug}:${new Date().toISOString().slice(0, 7)}`;
  try {
    const payment = await createFullPaymentOrder({
      db,
      surface: 'individual_app_subscription',
      referenceId,
      checkoutAttemptId: referenceId,
      customerExternalKey: `user:${user.id}`,
      customerEmail: user.email,
      fulfillmentType: 'individual_app_subscription',
      fulfillmentPayload: {
        customer_name: String(user.user_metadata?.full_name || user.email),
        renewal_name: `Invicta — ${plan.name}`,
        renewal_description: 'Invicta autonomous coding studio subscription. Access renews after payment is verified.',
        user_id: user.id,
        app_slug: INVICTA_APP_SLUG,
        plan_id: plan.slug,
        amount_cents: amountCents,
      },
      description: `Invicta — ${plan.name} monthly subscription`,
      lines: [
        {
          name: `Invicta — ${plan.name} monthly subscription`,
          quantity: 1,
          unitAmountCents: amountCents,
        },
      ],
      returnUrl: `${publicOrigin}/checkout/paypal/return?reference=${encodeURIComponent(referenceId)}`,
      cancelUrl: `${publicOrigin}/store/apps/invicta?payment=cancelled`,
      idempotencyKey: `individual-app-full-payment:${referenceId}`,
    });
    return NextResponse.json({
      checkoutUrl: payment.checkoutUrl,
      providerSessionId: payment.providerSessionId,
      provider: 'paypal',
      amountCents: payment.totalCents,
      disclosure: INVICTA_PURCHASE_DISCLOSURE,
      ...invictaAgreementReference(),
      ...invictaAddendumReference(),
      refundPolicyUrl: INVICTA_REFUND_POLICY_URL,
    });
  } catch {
    return NextResponse.json(
      { error: 'Checkout could not be started because billing is unavailable. Please try again.' },
      { status: 503 },
    );
  }
}
