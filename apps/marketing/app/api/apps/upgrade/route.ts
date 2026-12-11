import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { getIndividualAppCatalog } from '@/lib/apps/individual-app-plans';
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
  const user = verifiedSession.user;
  if (!user?.id || !user.email)
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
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
  let invoice: Awaited<ReturnType<ReturnType<typeof createQuickBooksBillingProvider>['createManualInvoice']>>;
  try {
    invoice = await createQuickBooksBillingProvider(db).createManualInvoice({
    idempotencyKey: `individual-app:${user.id}:${catalog.slug}:${plan.id}:${new Date().toISOString().slice(0, 7)}`,
    customer: {
      externalKey: `user:${user.id}`,
      displayName: String(user.user_metadata?.full_name || user.email),
      email: user.email,
    },
    lines: [
      {
        canonicalKey: `individual-app-${catalog.slug}-${plan.id}`,
        name: `${catalog.displayName} — ${plan.name} monthly subscription`,
        description: catalog.tagline,
        quantity: 1,
        unitAmountCents: Math.round(plan.priceMonthly * 100),
      },
    ],
    dueDate: new Date().toISOString().slice(0, 10),
    memo: `Elevate ${catalog.displayName} subscription`,
    fulfillment: {
      type: 'individual_app_subscription',
      payload: {
        customer_name: String(user.user_metadata?.full_name || user.email),
        renewal_name: `${catalog.displayName} — ${plan.name}`,
        renewal_description: catalog.tagline,
        user_id: user.id,
        app_slug: catalog.slug,
        plan_id: plan.id,
        amount_cents: Math.round(plan.priceMonthly * 100),
      },
    },
    });
  } catch {
    return NextResponse.json(
      { error: 'Checkout could not be started because billing is unavailable. Please try again.' },
      { status: 503 },
    );
  }

  if (!invoice.paymentUrl)
    return NextResponse.json(
      {
        error: 'QuickBooks created the invoice but no Pay Now link was returned.',
        invoiceId: invoice.providerInvoiceId,
      },
      { status: 503 },
    );

  return NextResponse.json({
    checkoutUrl: invoice.paymentUrl,
    invoiceId: invoice.providerInvoiceId,
  });
}
