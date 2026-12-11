import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import {
  getBasePlan,
  getAddOn,
  isAddonIncludedInPlan,
  overlappingAiTeamAddons,
  priceCents,
  addonPriceCents,
  type BillingInterval,
} from '@/lib/store/platform-pricing';
import { resolveTenantIdForUser } from '@/lib/platform/resolve-tenant-for-user';
import { resolveBillingOrganizationId } from '@/lib/platform/organization-features';
import { storeBillingKeys } from '@/lib/store/customer-billing';
import { normalizeAddonCode } from '@/lib/platform/feature-catalog';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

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
  const planId = typeof body.planId === 'string' ? body.planId : '';
  const interval: BillingInterval = body.interval === 'annual' ? 'annual' : 'monthly';
  const addonSlugs = [
    ...new Set(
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
  // Verify delivery can resolve the selected catalog before taking payment.
  const deliveryPlan = await admin
    .from('subscription_plans')
    .select('id')
    .eq('slug', plan.id)
    .eq('active', true)
    .maybeSingle();
  if (deliveryPlan.error || !deliveryPlan.data?.id)
    return NextResponse.json(
      { error: 'This plan is not ready for access activation.' },
      { status: 503 },
    );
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
    )
      return NextResponse.json(
        { error: 'A selected add-on is not ready for access activation.' },
        { status: 503 },
      );
  }
  const tenantId = await resolveTenantIdForUser(user.id);
  if (!tenantId)
    return NextResponse.json(
      {
        error: 'Set up the organization workspace before purchasing a subscription.',
        trialUrl: '/store/trial',
      },
      { status: 409 },
    );
  const billingOrganizationId = await resolveBillingOrganizationId(tenantId, admin);
  if (!billingOrganizationId)
    return NextResponse.json(
      { error: 'Complete organization billing setup before payment.' },
      { status: 409 },
    );

  const billingKeys = await storeBillingKeys(admin, user.id);
  if (!billingKeys.includes(`organization:${billingOrganizationId}`))
    return NextResponse.json({ error: 'Workspace billing administration is required.' }, { status: 403 });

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

  const baseAmount = priceCents(plan, interval);
  const addonLines = addons.map((addon) => ({
    canonicalKey: `platform-addon-${normalizeAddonCode(addon.slug)}-${interval}`,
    name: `${addon.name} — ${interval}`,
    description: addon.description,
    quantity: 1,
    unitAmountCents: addonPriceCents(addon, interval),
  }));
  const totalCents = baseAmount + addonLines.reduce((sum, line) => sum + line.unitAmountCents, 0);
  const configurationKey = createHash('sha256')
    .update(JSON.stringify({ addonCodes: [...addonCodes].sort(), totalCents }))
    .digest('hex')
    .slice(0, 16);
  const invoiceKey = `platform:${billingOrganizationId}:${plan.id}:${interval}:${new Date().toISOString().slice(0, 7)}:${configurationKey}`;
  const invoice = await createQuickBooksBillingProvider(admin).createManualInvoice({
    idempotencyKey: invoiceKey,
    customer: {
      externalKey: `organization:${billingOrganizationId}`,
      displayName: String(user.user_metadata?.full_name || user.email),
      email: user.email,
    },
    lines: [
      {
        canonicalKey: `platform-plan-${plan.id}-${interval}`,
        name: `${plan.name} platform subscription — ${interval}`,
        quantity: 1,
        unitAmountCents: baseAmount,
      },
      ...addonLines,
    ],
    dueDate: new Date().toISOString().slice(0, 10),
    memo: `Elevate platform subscription for organization ${billingOrganizationId}`,
    fulfillment: {
      type: 'platform_subscription',
      payload: {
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
    },
  });

  if (!invoice.paymentUrl)
    return NextResponse.json(
      {
        error: 'QuickBooks created the invoice, but no Pay Now link was returned.',
        invoiceId: invoice.providerInvoiceId,
      },
      { status: 503 },
    );

  return NextResponse.json({
    checkoutUrl: invoice.paymentUrl,
    invoiceId: invoice.providerInvoiceId,
  });
}
