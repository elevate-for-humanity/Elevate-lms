import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
import { getPublicOrigin } from '@/lib/routing/public-origin';
import {
  getBasePlan,
  getAddOn,
  isAddonIncludedInPlan,
  overlappingAiTeamAddons,
  platformQuote,
  type BillingInterval,
} from '@/lib/store/platform-pricing';
import { resolveTenantIdForUser } from '@/lib/platform/resolve-tenant-for-user';
import { resolveBillingOrganizationId } from '@/lib/platform/organization-features';
import { storeBillingKeys } from '@/lib/store/customer-billing';
import { normalizeAddonCode } from '@/lib/platform/feature-catalog';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  recordCheckoutAttemptOutcome,
  recordCheckoutAttemptStart,
} from '@/lib/store/checkout-attempts';
import { extractRequestMetadata } from '@/lib/legal/recordAgreementAcceptance';
import {
  invictaAgreementReference,
  recordInvictaAgreementAcceptance,
} from '@/lib/invicta/agreement';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';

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
  const authData = { user: verifiedSession.user };
  const authError = verifiedSession.error;
  const user = authData?.user;
  if (authError || !user?.id || !user.email)
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  try {
    assertFullPaymentOnly(body);
  } catch (error) {
    if (error instanceof FullPaymentRequiredError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  const planId = typeof body.planId === 'string' ? body.planId : '';
  const interval: BillingInterval = body.interval === 'annual' ? 'annual' : 'monthly';
  const addonSlugs = [
    ...new Set<string>(
      (Array.isArray(body.addonSlugs) ? body.addonSlugs : []).filter(
        (value: unknown): value is string => typeof value === 'string',
      ),
    ),
  ];
  const plan = getBasePlan(planId);
  if (!plan) return NextResponse.json({ error: 'Invalid subscription plan' }, { status: 400 });
  const addons = addonSlugs.map(getAddOn)
    .filter((addon) => addon !== undefined)
    .filter((addon) => !addon.hiddenFromMarketplace);
  if (addons.length !== addonSlugs.length)
    return NextResponse.json({ error: 'One or more add-ons are unavailable' }, { status: 400 });
  const redundant = addons.filter((addon) => isAddonIncludedInPlan(addon, plan));
  if (redundant.length)
    return NextResponse.json(
      {
        error: `The selected ${redundant.map((addon) => addon.name).join(', ')} add-on is already included in ${plan.name}.`,
      },
      { status: 400 },
    );

  const overlapping = overlappingAiTeamAddons(addons);
  if (overlapping.length) {
    return NextResponse.json({
      error: 'AI Business Team already includes ' + overlapping.map((addon) => addon.name).join(', ') + '.',
    }, { status: 400 });
  }

  const admin = await requireAdminClient();
  // A buyer who accepted the Invicta User Agreement in this checkout has
  // that acceptance recorded through the clickwrap ledger before payment;
  // the agreement + refund policy references ride every response below so
  // the purchase surface can show them at purchase time.
  if (body.agreementAccepted === true) {
    const { ipAddress, userAgent } = extractRequestMetadata(request.headers);
    const acceptance = await recordInvictaAgreementAcceptance(admin, {
      userId: user.id,
      userEmail: user.email,
      userRole: 'customer',
      signerName:
        (typeof body.signerName === 'string' && body.signerName.trim()) ||
        String(user.user_metadata?.full_name || user.email.split('@')[0]),
      ipAddress,
      userAgent,
      context: 'platform_checkout',
    });
    if (!acceptance.success) {
      return NextResponse.json(
        { error: 'Your agreement acceptance could not be recorded. No payment was started.' },
        { status: 500 },
      );
    }
  }
  // From here the attempt is on record: every exit below (readiness,
  // workspace setup, billing authority, provider failure, success) writes
  // its outcome, so a Subscribe click can no longer vanish without a trace.
  const attemptRowId = await recordCheckoutAttemptStart(admin, {
    surface: 'platform_plan',
    userId: user.id,
    selection: { planId: plan.id, interval, addonSlugs },
  });
  const blocked = async (failureReason: string) =>
    recordCheckoutAttemptOutcome(admin, attemptRowId, 'blocked', { failureReason });
  // Verify delivery can resolve the selected catalog before taking payment.
  const deliveryPlan = await admin
    .from('subscription_plans')
    .select('id')
    .eq('slug', plan.id)
    .eq('active', true)
    .maybeSingle();
  if (deliveryPlan.error || !deliveryPlan.data?.id) {
    await blocked('plan_not_ready_for_activation');
    return NextResponse.json(
      { error: 'This plan is not ready for access activation.' },
      { status: 503 },
    );
  }
  const addonCodes = addonSlugs.map(normalizeAddonCode);
  if (addonCodes.length) {
    const deliveryAddons = await admin
      .from('saas_addon_catalog')
      .select('code')
      .in('code', addonCodes)
      .eq('active', true);
    if (
      deliveryAddons.error ||
      addonCodes.some((code) => !deliveryAddons.data?.some((row) => row.code === code))
    ) {
      await blocked('addon_not_ready_for_activation');
      return NextResponse.json(
        { error: 'A selected add-on is not ready for access activation.' },
        { status: 503 },
      );
    }
  }
  const tenantId = await resolveTenantIdForUser(user.id);
  if (!tenantId) {
    await blocked('organization_workspace_not_set_up');
    return NextResponse.json(
      {
        error: 'Set up the organization workspace before purchasing a subscription.',
        trialUrl: '/store/trial',
      },
      { status: 409 },
    );
  }
  const billingOrganizationId = await resolveBillingOrganizationId(tenantId, admin);
  if (!billingOrganizationId) {
    await blocked('organization_billing_not_set_up');
    return NextResponse.json(
      { error: 'Complete organization billing setup before payment.' },
      { status: 409 },
    );
  }

  const billingKeys = await storeBillingKeys(admin, user.id);
  if (!billingKeys.includes(`organization:${billingOrganizationId}`)) {
    await blocked('workspace_billing_administration_required');
    return NextResponse.json({ error: 'Workspace billing administration is required.' }, { status: 403 });
  }

  const { data: existing, error: existingError } = await admin
    .from('organization_subscriptions')
    .select('status,billing_provider,provider_subscription_id,current_period_end')
    .eq('organization_id', billingOrganizationId)
    .maybeSingle();
  if (existingError) return NextResponse.json({ error: 'Existing billing could not be verified.' }, { status: 503 });
  if (
    existing?.provider_subscription_id &&
    ['active', 'trialing'].includes(existing.status || '') &&
    existing.billing_provider &&
    existing.billing_provider !== 'quickbooks'
  ) {
    logger.warn('[platform-checkout] preventing duplicate billing during provider cutover', {
      organizationId: billingOrganizationId,
      activeProvider: existing.billing_provider,
      currentPeriodEnd: existing.current_period_end,
    });
    await blocked('active_subscription_with_another_provider');
    return NextResponse.json(
      {
        error:
          'This organization already has an active subscription with another billing provider. Duplicate billing was prevented.',
        cutoverRequired: true,
        currentPeriodEnd: existing.current_period_end,
      },
      { status: 409 },
    );
  }

  const { baseCents, lines, totalCents } = platformQuote(plan, addons, interval);
  const addonLines = lines.map(({ addon, unitAmountCents }) => ({
    canonicalKey: `platform-addon-${normalizeAddonCode(addon.slug)}-${interval}`,
    name: `${addon.name} — ${interval}`,
    description: addon.description,
    quantity: 1,
    unitAmountCents,
  }));
  const configurationKey = createHash('sha256')
    .update(JSON.stringify({ addonCodes: [...addonCodes].sort(), totalCents }))
    .digest('hex')
    .slice(0, 16);
  const referenceId = `platform:${billingOrganizationId}:${plan.id}:${interval}:${new Date().toISOString().slice(0, 7)}:${configurationKey}`;
  const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
  try {
    const payment = await createFullPaymentOrder({
      db: admin,
      surface: 'platform_plan',
      referenceId,
      checkoutAttemptId: referenceId,
      customerExternalKey: `organization:${billingOrganizationId}`,
      customerEmail: user.email,
      fulfillmentType: 'platform_subscription',
      fulfillmentPayload: {
        customer_name: String(user.user_metadata?.full_name || user.email),
        renewal_name: `${plan.name} platform subscription`,
        renewal_description: `Includes selected add-ons: ${addonSlugs.join(', ') || 'none'}`,
        user_id: user.id,
        customer_email: user.email,
        organization_id: billingOrganizationId,
        tenant_id: tenantId,
        plan_id: plan.id,
        billing_interval: interval,
        addon_codes: addonCodes,
        amount_cents: totalCents,
      },
      description: `Elevate platform subscription — ${plan.name} (${interval})`,
      lines: [
        {
          name: `${plan.name} platform subscription — ${interval}`,
          quantity: 1,
          unitAmountCents: baseCents,
        },
        ...addonLines.map((line) => ({
          name: line.name,
          quantity: line.quantity,
          unitAmountCents: line.unitAmountCents,
        })),
      ],
      returnUrl: `${publicOrigin}/checkout/paypal/return?reference=${encodeURIComponent(referenceId)}`,
      cancelUrl: `${publicOrigin}/store/plans?payment=cancelled`,
      idempotencyKey: `platform-full-payment:${referenceId}`,
    });
    await recordCheckoutAttemptOutcome(admin, attemptRowId, 'payment_pending', {
      providerSessionId: payment.providerSessionId,
      organizationId: billingOrganizationId,
    });
    return NextResponse.json({
      checkoutUrl: payment.checkoutUrl,
      providerSessionId: payment.providerSessionId,
      provider: 'paypal',
      amountCents: payment.totalCents,
      ...invictaAgreementReference(),
      refundPolicyUrl: INVICTA_REFUND_POLICY_URL,
    });
  } catch (error) {
    await recordCheckoutAttemptOutcome(admin, attemptRowId, 'failed', {
      failureReason: 'paypal_full_payment_unavailable',
      organizationId: billingOrganizationId,
    });
    logger.error('[platform-checkout] full payment creation failed', error, {
      organizationId: billingOrganizationId,
      planId: plan.id,
      interval,
    });
    return NextResponse.json(
      {
        error: 'Secure checkout could not be started. No charge was made. Please try again shortly.',
        code: 'payment_unavailable',
        retryable: true,
      },
      { status: 503 },
    );
  }
}
