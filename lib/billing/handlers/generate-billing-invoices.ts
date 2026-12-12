import { NextRequest, NextResponse } from 'next/server';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { deliverImplementationInvoice } from '@/lib/billing/deliver-implementation-invoice';
import { nextInvoiceDate, type BillingCadence } from '@/lib/billing/schedule';
<<<<<<< HEAD
import { apprenticeInvoiceAmount } from '@/lib/billing/tuition-final-installment';
=======
import { recordDunningEvent, SUBSCRIPTION_FULFILLMENT_TYPES } from '@/lib/billing/dunning';
>>>>>>> 39e2d123bc (fix(subscriptions): cleaning membership, recurring schedules, pause/cancel, dunning)
import { logger } from '@/lib/logger';
import { requireAdminClient } from '@/lib/supabase/admin';

export interface GenerateBillingInvoicesResult {
  processed: number;
  failed: number;
  skipped: number;
  results: Array<{ scheduleId: string; ok: boolean; skipped?: boolean; error?: string }>;
}

/**
 * Generate due QuickBooks manual invoices for active schedules. This is the
 * recurring engine for platform plans/add-ons, app/course-builder/host-shop
 * subscriptions, cleaning membership and store subscription renewals (all
 * collection_mode='manual_invoice'). It is idempotent per schedule+date and
 * safe to call from the 5-minute fulfillment sweeper: a generation failure
 * is recorded once per day in the dunning ledger and retried the next day,
 * never hammered every sweep. Automatic PayPal schedules are NOT invoiced
 * here; PayPal collects them (see recurring sweep not_configured reporting).
 */
export async function generateDueBillingInvoices(
  db: any,
  options: { now?: Date; createInvoice?: (input: any) => Promise<any> } = {},
): Promise<GenerateBillingInvoicesResult> {
  const now = options.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const { data: schedules, error } = await db
    .from('billing_schedules')
    .select('*')
    .eq('provider', 'quickbooks')
    .eq('collection_mode', 'manual_invoice')
    .eq('status', 'active')
    .lte('next_invoice_date', today)
    .limit(100);
  if (error) throw new Error(error.message);

  const createInvoice = options.createInvoice
    ?? ((input: any) => createQuickBooksBillingProvider(db).createManualInvoice(input));
  const results: GenerateBillingInvoicesResult['results'] = [];
  for (const schedule of schedules || []) {
    const failureKey = `generation-failed:${schedule.id}:${schedule.next_invoice_date}:${today}`;
    try {
      // Ledger is a retry throttle, never a billing blocker: if it cannot
      // be read (e.g. migration not yet applied), generation proceeds.
      let priorFailure: any = null;
      try {
        priorFailure = await db.from('billing_dunning_events').select('id')
          .eq('dedupe_key', failureKey).maybeSingle();
      } catch { priorFailure = null; }
      if (priorFailure?.data) {
        results.push({ scheduleId: schedule.id, ok: false, skipped: true, error: 'Generation already failed today; retry is scheduled for tomorrow.' });
        continue;
      }
      const tuitionBalance = schedule.fulfillment_payload?.remaining_tuition_cents;
      if (tuitionBalance !== undefined && (!Number.isSafeInteger(tuitionBalance) || tuitionBalance <= 0))
        throw new Error('The remaining tuition balance must be reconciled before another invoice is issued.');
      const capped = Number.isSafeInteger(tuitionBalance) && tuitionBalance > 0;
<<<<<<< HEAD
      const installment = apprenticeInvoiceAmount(schedule);
      const amountCents = capped ? Math.min(installment, tuitionBalance) : installment;
      const invoice = await provider.createManualInvoice({
=======
      const amountCents = capped ? Math.min(schedule.amount_cents, tuitionBalance) : schedule.amount_cents;
      const invoice = await createInvoice({
>>>>>>> 39e2d123bc (fix(subscriptions): cleaning membership, recurring schedules, pause/cancel, dunning)
        idempotencyKey: `schedule:${schedule.id}:${schedule.next_invoice_date}`,
        billingScheduleId: schedule.id,
        customer: {
          externalKey: schedule.customer_external_key,
          displayName: schedule.customer_name,
          email: schedule.customer_email,
        },
        lines: [
          {
            canonicalKey: schedule.canonical_product_key,
            name: schedule.product_name,
            description: schedule.product_description || undefined,
            quantity: 1,
            unitAmountCents: amountCents,
          },
        ],
        dueDate: schedule.next_invoice_date,
        memo: `Scheduled ${schedule.cadence} Elevate invoice`,
        fulfillment: schedule.fulfillment_type
          ? {
              type: schedule.fulfillment_type,
              payload: { ...schedule.fulfillment_payload, amount_cents: amountCents },
            }
          : undefined,
      });
      if (schedule.fulfillment_type === 'implementation_installment') {
        await deliverImplementationInvoice(db, schedule, invoice.providerInvoiceId, amountCents);
      }
      const remaining =
        schedule.remaining_invoices == null ? null : Math.max(0, schedule.remaining_invoices - 1);
      const balanceAfterInvoice = capped ? tuitionBalance - amountCents : null;
      const completed = remaining === 0 || balanceAfterInvoice === 0;
      let nextDate = nextInvoiceDate(schedule.next_invoice_date, schedule.cadence as BillingCadence);
      // Subscription renewals never back-bill periods that elapsed while a
      // schedule was paused/suspended: one renewal invoice, then the next
      // date moves into the future. Tuition installments keep single-step
      // advancement so owed installments are never skipped.
      if ((SUBSCRIPTION_FULFILLMENT_TYPES as readonly string[]).includes(schedule.fulfillment_type)) {
        for (let guard = 0; nextDate <= today && guard < 240; guard += 1)
          nextDate = nextInvoiceDate(nextDate, schedule.cadence as BillingCadence);
      }
      const update = await db
        .from('billing_schedules')
        .update({
          remaining_invoices: remaining,
          ...(capped ? { fulfillment_payload: { ...schedule.fulfillment_payload, remaining_tuition_cents: balanceAfterInvoice } } : {}),
          status: completed ? 'completed' : 'active',
          next_invoice_date: completed ? schedule.next_invoice_date : nextDate,
          updated_at: now.toISOString(),
        })
        .eq('id', schedule.id)
        .eq('next_invoice_date', schedule.next_invoice_date)
        .eq('status', 'active');
      if (update.error) throw new Error(update.error.message);
      results.push({ scheduleId: schedule.id, ok: true });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Unknown billing error';
      logger.error('[billing-schedule] invoice generation failed', cause, {
        scheduleId: schedule.id,
      });
      try {
        await recordDunningEvent(db, {
          scheduleId: schedule.id,
          stage: 'generation_failed',
          status: 'recorded',
          recipientEmail: schedule.customer_email ?? null,
          detail: message,
          nextAttemptAt: new Date(now.getTime() + 86_400_000).toISOString(),
          dedupeKey: failureKey,
        });
      } catch { /* ledger failure must not mask the generation failure */ }
      results.push({ scheduleId: schedule.id, ok: false, error: message });
    }
  }

  return {
    processed: results.length,
    failed: results.filter((result) => !result.ok && !result.skipped).length,
    skipped: results.filter((result) => result.skipped).length,
    results,
  };
}

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const db = await requireAdminClient();
  try {
    const result = await generateDueBillingInvoices(db);
    return NextResponse.json(
      { ok: result.failed === 0, ...result },
      { status: result.failed ? 207 : 200 },
    );
  } catch (cause) {
    return NextResponse.json(
      { error: cause instanceof Error ? cause.message : 'Billing invoice generation failed.' },
      { status: 500 },
    );
  }
}
