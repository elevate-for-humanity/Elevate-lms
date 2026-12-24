import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
// Tier amounts and labels come from the canonical host-shop tier table
// (lib/billing/host-shop-tiers) — the single source every host-shop surface
// reads. This route stays independent of the retired subscription lifecycle
// module without keeping its own literal copy of the money values.
import {
  HOST_SHOP_TIER_AMOUNTS,
  HOST_SHOP_TIER_LABELS,
  isHostShopTier,
} from '@/lib/billing/host-shop-tiers';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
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
  if (!user?.id || !user.email) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  try {
    assertFullPaymentOnly(body);
  } catch (error) {
    if (error instanceof FullPaymentRequiredError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  const tier = body.tier;
  const requestedPartnerId = typeof body.partnerId === 'string' ? body.partnerId : '';
  if (!isHostShopTier(tier)) {
    return NextResponse.json({ error: 'Invalid host shop tier' }, { status: 400 });
  }

  const admin = await requireAdminClient();
  let membershipQuery = admin
    .from('partner_users')
    .select('partner_id,role,status')
    .eq('user_id', user.id);
  if (requestedPartnerId) membershipQuery = membershipQuery.eq('partner_id', requestedPartnerId);
  const { data: memberships, error: membershipError } = await membershipQuery;
  if (membershipError)
    return NextResponse.json({ error: 'Could not resolve host shop account' }, { status: 500 });

  const activeMemberships = (memberships ?? []).filter(
    (row) => row.status === 'active' && ['owner', 'partner_admin', 'admin'].includes(row.role),
  );
  if (activeMemberships.length !== 1) {
    return NextResponse.json(
      {
        error: activeMemberships.length
          ? 'Select exactly one host shop account'
          : 'Active host shop billing administration is required',
      },
      { status: 409 },
    );
  }

  const partnerId = activeMemberships[0].partner_id as string;
  const { data: partner } = await admin
    .from('partners')
    .select(
      'id,name,dba,shop_name,owner_name,contact_name,contact_email,contact_phone,phone,status,approval_status',
    )
    .eq('id', partnerId)
    .maybeSingle();
  if (!partner)
    return NextResponse.json({ error: 'Host shop partner record not found' }, { status: 404 });
  if (partner.approval_status && partner.approval_status !== 'approved') {
    return NextResponse.json(
      { error: 'Host shop approval is required before subscribing' },
      { status: 403 },
    );
  }

  const { data: shop } = await admin
    .from('shops')
    .select('id,name,email,phone,active')
    .eq('partner_id', partnerId)
    .eq('active', true)
    .maybeSingle();

  let { data: partnership } = await admin
    .from('host_shop_partnerships')
    .select('id,partner_tier,subscription_status,stripe_subscription_id')
    .eq('partner_id', partnerId)
    .maybeSingle();

  if (!partnership) {
    const { data: created, error: createError } = await admin
      .from('host_shop_partnerships')
      .insert({
        partner_id: partnerId,
        shop_id: shop?.id ?? null,
        owner_id: user.id,
        business_name: partner.shop_name || partner.dba || partner.name,
        contact_name: partner.contact_name || partner.owner_name,
        contact_email: partner.contact_email || user.email,
        contact_phone: partner.contact_phone || partner.phone || shop?.phone || null,
        status: 'pending',
        partner_tier: 'free',
        subscription_status: 'inactive',
        portal_access_enabled: false,
      })
      .select('id,partner_tier,subscription_status,stripe_subscription_id')
      .single();
    if (createError || !created) {
      return NextResponse.json(
        { error: 'Could not create host shop billing profile' },
        { status: 500 },
      );
    }
    partnership = created;
  }

  if (
    partnership.stripe_subscription_id &&
    ['active', 'trialing'].includes(partnership.subscription_status || '')
  ) {
    return NextResponse.json(
      {
        error:
          'This host shop still has an active legacy subscription. QuickBooks billing was not started, preventing a duplicate charge.',
        cutoverRequired: true,
      },
      { status: 409 },
    );
  }

  const customerEmail = partner.contact_email || shop?.email || user.email;
  const customerName = partner.shop_name || partner.dba || partner.name || customerEmail;
  const amountCents = HOST_SHOP_TIER_AMOUNTS[tier];
  const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
  const referenceId = `host-shop:${partnership.id}:${tier}:${new Date().toISOString().slice(0, 7)}`;
  try {
    const payment = await createFullPaymentOrder({
      db: admin,
      surface: 'host_shop_subscription',
      referenceId,
      checkoutAttemptId: referenceId,
      customerExternalKey: `partner:${partnerId}`,
      customerEmail,
      fulfillmentType: 'host_shop_subscription',
      fulfillmentPayload: {
        customer_name: customerName,
        renewal_name: HOST_SHOP_TIER_LABELS[tier],
        partnership_id: partnership.id,
        partner_id: partnerId,
        shop_id: shop?.id || null,
        tier,
        amount_cents: amountCents,
        billing_provider: 'paypal',
        provider_subscription_id: null,
      },
      description: HOST_SHOP_TIER_LABELS[tier],
      lines: [
        {
          name: HOST_SHOP_TIER_LABELS[tier],
          quantity: 1,
          unitAmountCents: amountCents,
        },
      ],
      returnUrl: `${publicOrigin}/checkout/paypal/return?reference=${encodeURIComponent(referenceId)}`,
      cancelUrl: `${publicOrigin}/host-shop?payment=cancelled`,
      idempotencyKey: `host-shop-full-payment:${referenceId}`,
    });
    return NextResponse.json({
      providerSessionId: payment.providerSessionId,
      checkoutUrl: payment.checkoutUrl,
      url: payment.checkoutUrl,
      provider: 'paypal',
      tierLabel: HOST_SHOP_TIER_LABELS[tier],
      amountCents: payment.totalCents,
    });
  } catch {
    return NextResponse.json(
      { error: 'Host shop checkout could not be started. Please try again.' },
      { status: 503 },
    );
  }
}
