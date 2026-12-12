import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { getIndividualAppCatalog } from '@/lib/apps/individual-app-plans';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Issue the standalone invoice. Paid delivery provisions the workspace and starts renewal. */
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
  const displayName = String(user.user_metadata?.full_name || user.email);
  let invoice: Awaited<
    ReturnType<ReturnType<typeof createQuickBooksBillingProvider>['createManualInvoice']>
  >;
  try {
    invoice = await createQuickBooksBillingProvider(db).createManualInvoice({
      idempotencyKey: `course-builder:${user.id}:${new Date().toISOString().slice(0, 7)}`,
      customer: {
        externalKey: `user:${user.id}`,
        displayName,
        email: user.email,
      },
      lines: [
        {
          canonicalKey: `individual-app-course-builder-${plan.id}`,
          name: `${catalog.displayName} — ${plan.name} monthly subscription`,
          description: catalog.tagline,
          quantity: 1,
          unitAmountCents: amountCents,
        },
      ],
      dueDate: new Date().toISOString().slice(0, 10),
      memo: `Elevate ${catalog.displayName} subscription`,
      fulfillment: {
        type: 'course_builder_subscription',
        payload: {
          user_id: user.id,
          customer_email: user.email,
          customer_name: displayName,
          renewal_name: `${catalog.displayName} — ${plan.name}`,
          renewal_description: catalog.tagline,
          plan_id: plan.id,
          amount_cents: amountCents,
        },
      },
    });
  } catch {
    return NextResponse.json(
      { error: 'QuickBooks could not create the Course Builder invoice.' },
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
