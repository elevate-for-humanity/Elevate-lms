import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { nextInvoiceDate } from '@/lib/billing/schedule';
import { getIndividualAppCatalog } from '@/lib/apps/individual-app-plans';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Self-serve checkout for the standalone Course Builder subscription.
 *
 * Mirrors /api/apps/upgrade, with two differences that are the point of this
 * route: the fulfillment type is 'course_builder_subscription' (payment
 * delivery provisions the buyer's personal workspace and grants it the
 * `course_builder` entitlement via apply_paid_course_builder_subscription),
 * and the billing schedule is written only after QuickBooks returns a
 * confirmed Pay Now link — an unpaid, link-less invoice must never leave an
 * active schedule behind.
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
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

  // The Pay Now link must be confirmed before any billing schedule exists.
  if (!invoice.paymentUrl)
    return NextResponse.json(
      {
        error: 'QuickBooks created the invoice but no Pay Now link was returned.',
        invoiceId: invoice.providerInvoiceId,
      },
      { status: 503 },
    );

  const schedule = await db.from('billing_schedules').upsert(
    {
      customer_external_key: `user:${user.id}`,
      customer_name: displayName,
      customer_email: user.email,
      canonical_product_key: 'individual-app-course-builder',
      product_name: `${catalog.displayName} — ${plan.name}`,
      product_description: catalog.tagline,
      provider: 'quickbooks',
      amount_cents: amountCents,
      cadence: 'monthly',
      next_invoice_date: nextInvoiceDate(new Date().toISOString().slice(0, 10), 'monthly'),
      status: 'active',
      fulfillment_type: 'course_builder_subscription',
      fulfillment_payload: {
        user_id: user.id,
        customer_email: user.email,
        customer_name: displayName,
        plan_id: plan.id,
        amount_cents: amountCents,
      },
    },
    { onConflict: 'provider,customer_external_key,canonical_product_key' },
  );
  // The invoice and its Pay Now link are real at this point, and delivery is
  // driven by the paid invoice — so a schedule write failure must not strand
  // the buyer. Return the genuine link and flag the schedule for follow-up.
  return NextResponse.json({
    checkoutUrl: invoice.paymentUrl,
    invoiceId: invoice.providerInvoiceId,
    ...(schedule.error ? { warning: 'schedule_not_saved' } : {}),
  });
}
