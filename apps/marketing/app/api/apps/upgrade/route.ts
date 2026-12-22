import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
import { getIndividualAppCatalog } from '@/lib/apps/individual-app-plans';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getPublicOrigin } from '@/lib/routing/public-origin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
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
  const appSlug = typeof body.appSlug === 'string' ? body.appSlug : '';
  const planId = typeof body.plan === 'string' ? body.plan : '';
  const catalog = getIndividualAppCatalog(appSlug);
  const plan = catalog?.plans.find((item) => item.id === planId);
  if (!catalog || !plan)
    return NextResponse.json({ error: 'Invalid app or plan' }, { status: 400 });
  // Course Builder is sold only through /api/apps/course-builder/checkout:
  // its payment must carry the course_builder_subscription fulfillment type
  // so delivery can provision the buyer's workspace. This route's
  // individual_app_subscription delivery cannot grant that entitlement.
  if (catalog.slug === 'course-builder')
    return NextResponse.json(
      { error: 'Course Builder checkout is available on the Course Builder store page.' },
      { status: 400 },
    );

  const db = await requireAdminClient();
  const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
  const amountCents = Math.round(plan.priceMonthly * 100);
  const referenceId = `individual-app:${user.id}:${catalog.slug}:${plan.id}:${new Date().toISOString().slice(0, 7)}`;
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
        renewal_name: `${catalog.displayName} — ${plan.name}`,
        renewal_description: catalog.tagline,
        user_id: user.id,
        app_slug: catalog.slug,
        plan_id: plan.id,
        amount_cents: amountCents,
      },
      description: `${catalog.displayName} — ${plan.name} monthly subscription`,
      lines: [
        {
          name: `${catalog.displayName} — ${plan.name} monthly subscription`,
          quantity: 1,
          unitAmountCents: amountCents,
        },
      ],
      returnUrl: `${publicOrigin}/checkout/paypal/return?reference=${encodeURIComponent(referenceId)}`,
      cancelUrl: `${publicOrigin}/store/apps?payment=cancelled`,
      idempotencyKey: `individual-app-full-payment:${referenceId}`,
    });
    return NextResponse.json({
      checkoutUrl: payment.checkoutUrl,
      providerSessionId: payment.providerSessionId,
      provider: 'paypal',
      amountCents: payment.totalCents,
    });
  } catch {
    return NextResponse.json(
      { error: 'Checkout could not be started because billing is unavailable. Please try again.' },
      { status: 503 },
    );
  }
}
