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

/** Collect the first full payment. Paid delivery provisions the workspace and starts renewal. */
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
  const planId = typeof body.plan === 'string' && body.plan ? body.plan : 'starter';
  const catalog = getIndividualAppCatalog('course-builder');
  const plan = catalog?.plans.find((item) => item.id === planId);
  if (!catalog || !plan)
    return NextResponse.json({ error: 'Invalid plan' }, { status: 400 });

  const db = await requireAdminClient();

  // Verify delivery can resolve the standalone add-on before taking payment,
  // the same readiness gate /api/store/platform-checkout applies to plans.
  const addon = await db
    .from('saas_addon_catalog')
    .select('code')
    .eq('code', 'course-builder')
    .eq('active', true)
    .maybeSingle();
  if (addon.error || !addon.data)
    return NextResponse.json(
      { error: 'Course Builder is not ready for access activation.' },
      { status: 503 },
    );

  const amountCents = Math.round(plan.priceMonthly * 100);
  const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
  const referenceId = `course-builder:${user.id}:${plan.id}:${new Date().toISOString().slice(0, 7)}`;
  try {
    const payment = await createFullPaymentOrder({
      db,
      surface: 'course_builder_subscription',
      referenceId,
      checkoutAttemptId: referenceId,
      customerExternalKey: `user:${user.id}`,
      customerEmail: user.email,
      fulfillmentType: 'course_builder_subscription',
      fulfillmentPayload: {
        user_id: user.id,
        customer_email: user.email,
        customer_name: String(user.user_metadata?.full_name || user.email),
        renewal_name: `${catalog.displayName} — ${plan.name}`,
        renewal_description: catalog.tagline,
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
      cancelUrl: `${publicOrigin}/store/apps/course-builder?payment=cancelled`,
      idempotencyKey: `course-builder-full-payment:${referenceId}`,
    });
    return NextResponse.json({
      checkoutUrl: payment.checkoutUrl,
      providerSessionId: payment.providerSessionId,
      provider: 'paypal',
      amountCents: payment.totalCents,
    });
  } catch {
    return NextResponse.json(
      { error: 'Course Builder checkout could not be started. Please try again.' },
      { status: 503 },
    );
  }
}
