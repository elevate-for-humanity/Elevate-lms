// pre-auth-registry: exempt - resolveOwnedSite verifies the authenticated user and website ownership before any insert; its error result is returned immediately.
import { NextRequest, NextResponse } from 'next/server';
import { checkDomainPurchase, isDomaineeConfigured } from '@/lib/domainee/client';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
import { requireAdminClient } from '@/lib/supabase/admin';
import { requireCustomDomainEntitlement, resolveOwnedSite, validateHostname } from '@/lib/domainee/site-resolver';
import { getPublicOrigin } from '@/lib/routing/public-origin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ websiteId: string }> }) {
  const { websiteId } = await params;
  const resolved = await resolveOwnedSite(websiteId);
  if ('error' in resolved) return resolved.error;
  const entitlementError = requireCustomDomainEntitlement(resolved.entitlement);
  if (entitlementError) return entitlementError;
  if (!isDomaineeConfigured()) return NextResponse.json({ error: 'Domain service is temporarily unavailable.' }, { status: 503 });

  const body = await request.json().catch(() => ({}));
  try {
    assertFullPaymentOnly(body);
  } catch (error) {
    if (error instanceof FullPaymentRequiredError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  const hostname = validateHostname(String(body.hostname || ''));
  if (!hostname) return NextResponse.json({ error: 'Enter a valid domain.' }, { status: 400 });
  const registrant = body.registrant && typeof body.registrant === 'object' ? body.registrant : null;
  if (!registrant) return NextResponse.json({ error: 'Registrant information is required.' }, { status: 400 });

  const quote = await checkDomainPurchase(hostname);
  if (!quote.available) return NextResponse.json({ error: 'That domain is no longer available.' }, { status: 409 });
  const markupCents = Math.max(0, Number(process.env.DOMAIN_RETAIL_MARKUP_CENTS ?? 1000) || 1000);
  const retailCents = quote.pricing.totalCents + markupCents;
  const db = await requireAdminClient();
  const { data: profile } = await db.from('profiles').select('full_name,email').eq('id', resolved.ownerUserId).maybeSingle();
  const email = profile?.email || resolved.user.email;
  if (!email) return NextResponse.json({ error: 'A billing email is required.' }, { status: 400 });

  const prior = await db.from('website_domains')
    .select('id,retail_cents')
    .eq('website_id', websiteId)
    .eq('user_id', resolved.ownerUserId)
    .eq('hostname', hostname)
    .eq('mode', 'purchase')
    .eq('status', 'awaiting_payment')
    .eq('payment_status', 'pending')
    .maybeSingle();
  if (prior.error) return NextResponse.json({ error: 'Existing domain checkout could not be verified.' }, { status: 503 });
  if (prior.data && Number(prior.data.retail_cents) !== retailCents)
    return NextResponse.json({ error: 'Domain price changed. Refresh checkout before paying.' }, { status: 409 });
  const { data: domain, error } = prior.data
    ? { data: prior.data, error: null }
    : await db.from('website_domains').insert({
        website_id: websiteId,
        user_id: resolved.ownerUserId,
        hostname,
        mode: 'purchase',
        status: 'awaiting_payment',
        payment_status: 'pending',
        provider_cost_cents: quote.pricing.totalCents,
        retail_cents: retailCents,
        origin_url: resolved.originUrl,
        customer_reference: `elevate-${resolved.ownerUserId}-${websiteId}`,
        billing_provider: 'paypal',
        metadata: { registrant, years: 1 },
      }).select('id,retail_cents').single();
  if (error || !domain) return NextResponse.json({ error: error?.message || 'Could not prepare domain order.' }, { status: 500 });

  const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
  try {
    const payment = await createFullPaymentOrder({
      db,
      surface: 'website_domain_purchase',
      referenceId: `website-domain:${domain.id}`,
      checkoutAttemptId: `website-domain:${domain.id}`,
      customerExternalKey: `user:${resolved.ownerUserId}`,
      customerEmail: email,
      fulfillmentType: 'website_domain_purchase',
      fulfillmentPayload: {
        domain_record_id: domain.id,
        user_id: resolved.ownerUserId,
        amount_cents: retailCents,
      },
      description: `Domain registration — ${hostname}`,
      lines: [
        {
          name: `Domain registration — ${hostname}`,
          quantity: 1,
          unitAmountCents: retailCents,
        },
      ],
      returnUrl: `${publicOrigin}/checkout/paypal/return?reference=${encodeURIComponent(`website-domain:${domain.id}`)}`,
      cancelUrl: `${publicOrigin}/apps/website-builder/sites/${encodeURIComponent(websiteId)}/domains?payment=cancelled`,
      idempotencyKey: `website-domain-full-payment:${domain.id}`,
    });
    await db.from('website_domains').update({ provider_invoice_id: payment.providerSessionId, updated_at: new Date().toISOString() }).eq('id', domain.id);
    return NextResponse.json({
      checkoutUrl: payment.checkoutUrl,
      providerSessionId: payment.providerSessionId,
      provider: 'paypal',
      domainId: domain.id,
      amountCents: payment.totalCents,
    });
  } catch (cause) {
    await db.from('website_domains').update({ status: 'failed', error: cause instanceof Error ? cause.message : 'Payment creation failed.' }).eq('id', domain.id);
    return NextResponse.json({ error: 'Unable to start domain checkout.' }, { status: 500 });
  }
}
