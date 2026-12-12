import { processCleaningOutbox } from '@/lib/cleaning/outbox';
import { NextRequest, NextResponse } from 'next/server';
import { fulfillPaidBillingInvoice } from '@/lib/billing/fulfillment';
import { recordStoreSubscriptionPayment } from '@/lib/store/subscription-ledger';
import { ensureStoreOrderSubscriptionSchedules } from '@/lib/billing/subscription-schedules';
import { clearDunningForSchedule } from '@/lib/billing/dunning';
import { runRecurringBillingSweep } from '@/lib/billing/recurring-sweep';
import { applyCleaningCommerceConfig } from '@/lib/cleaning/apply-site-config';
import { logger } from '@/lib/logger';
import { requireAdminClient } from '@/lib/supabase/admin';

export interface BillingFulfillmentProcessingResult {
  processed: number;
  completed: number;
  failed: number;
  skipped: number;
  error?: string;
}

/**
 * Drain the billing fulfillment outbox. This is the only code that advances
 * a paid invoice into its enrollment/subscription effects, so every path
 * that confirms a payment (QuickBooks webhook, learner payment refresh)
 * calls it inline right after queueing; the cron route remains as the
 * retry sweeper for anything that still fails here.
 */
export async function processBillingFulfillmentJobs(
  db: Awaited<ReturnType<typeof requireAdminClient>>,
  limit = 100,
): Promise<BillingFulfillmentProcessingResult> {
  const { data: jobs, error } = await db
    .from('billing_fulfillment_jobs')
    .select('id,billing_invoice_id,fulfillment_type,payload,attempts')
    .in('status', ['pending', 'failed'])
    .lt('attempts', 5)
    .order('created_at')
    .limit(limit);
  if (error) return { processed: 0, completed: 0, failed: 0, skipped: 0, error: 'Could not load billing fulfillment jobs.' };
  let completed = 0;
  let failed = 0;
  let skipped = 0;
  for (const job of jobs || []) {
    const claimed = await db
      .from('billing_fulfillment_jobs')
      .update({
        status: 'processing',
        attempts: job.attempts + 1,
        updated_at: new Date().toISOString(),
      })
      .eq('id', job.id)
      .in('status', ['pending', 'failed'])
      .select('id')
      .maybeSingle();
    if (claimed.error) {
      failed += 1;
      continue;
    }
    if (!claimed.data) {
      skipped += 1;
      continue;
    }
    try {
      const invoice = await db
        .from('billing_invoices')
        .select('status,fulfillment_type,fulfillment_payload,paid_at,customer_email,billing_schedule_id')
        .eq('id', job.billing_invoice_id)
        .maybeSingle();
      if (
        invoice.error ||
        invoice.data?.status !== 'paid' ||
        invoice.data?.fulfillment_type !== job.fulfillment_type
      )
        throw new Error('Paid invoice delivery could not be verified.');
      if (['platform_subscription', 'individual_app_subscription'].includes(job.fulfillment_type)) {
        // Confirm the independent commerce ledger before granting application
        // access. A failed destination delivery stays retryable in this outbox.
        await recordStoreSubscriptionPayment(job.billing_invoice_id);
      }
      await fulfillPaidBillingInvoice(db, {
        ...job,
        payload: invoice.data.fulfillment_payload,
        paid_at: invoice.data.paid_at,
        customer_email: invoice.data.customer_email,
      });
      if (['platform_subscription', 'individual_app_subscription', 'course_builder_subscription', 'host_shop_subscription'].includes(job.fulfillment_type)) {
        // One combined schedule per buyer+plan; add-ons ride the same
        // renewal invoice (separate add-on schedules would double-bill).
        const schedule = await db.rpc('schedule_paid_store_subscription', { p_invoice_id: job.billing_invoice_id });
        if (schedule.error || !schedule.data) {
          throw new Error(schedule.error?.message || 'Paid subscription renewal scheduling could not be verified.');
        }
      }
      if (job.fulfillment_type === 'store_order') {
        // Subscription cart items (Monthly/Community products) get their
        // recurring schedule only now, on verified payment.
        await ensureStoreOrderSubscriptionSchedules(db, job.billing_invoice_id);
      }
      if (invoice.data.billing_schedule_id) {
        await clearDunningForSchedule(db, invoice.data.billing_schedule_id);
      }
      const saved = await db
        .from('billing_fulfillment_jobs')
        .update({ status: 'completed', last_error: null, updated_at: new Date().toISOString() })
        .eq('id', job.id);
      if (saved.error) throw new Error('Delivery completed but its status could not be saved.');
      completed += 1;
    } catch (cause) {
      failed += 1;
      const message = cause instanceof Error ? cause.message : String(cause);
      logger.error('[billing-fulfillment] job failed', cause, {
        jobId: job.id,
        type: job.fulfillment_type,
      });
      await db
        .from('billing_fulfillment_jobs')
        .update({
          status: 'failed',
          last_error: message.slice(0, 1000),
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id);
    }
  }
  return { processed: (jobs || []).length, completed, failed, skipped };
}

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const db = await requireAdminClient();
  const result = await processBillingFulfillmentJobs(db);
  if (result.error)
    return NextResponse.json(
      { error: result.error },
      { status: 500 },
    );
  const { processed, completed, failed, skipped } = result;
  let cleaningNotifications: { sent: number; held: number } | null = null;
  let cleaningNotificationError: string | null = null;
  try { cleaningNotifications = await processCleaningOutbox(db); } catch { cleaningNotificationError = 'Cleaning notification processing needs review.'; }
  // Guarded idempotent cleaning commerce config apply (membership/booking
  // pages + enableCommerce). No-ops once applied; a divergent draft is
  // reported, never clobbered.
  let cleaningConfig: { applied: boolean; alreadyApplied: boolean; reason?: string } | null = null;
  let cleaningConfigError: string | null = null;
  try { cleaningConfig = await applyCleaningCommerceConfig(db); } catch { cleaningConfigError = 'Cleaning commerce config apply needs review.'; }
  // Recurring billing: due renewal invoices, failed-renewal dunning, and
  // honest PayPal not_configured reporting, on this already-scheduled cron.
  let recurring: Record<string, unknown> | null = null;
  let recurringError: string | null = null;
  try { recurring = await runRecurringBillingSweep(db); } catch { recurringError = 'Recurring billing sweep needs review.'; }
  const recurringFailed = Boolean(recurringError || (recurring && recurring.ok === false));
  // Notification/config/recurring failures are reported separately; unrelated
  // paid deliveries retain their own result.
  const ok = failed === 0 && !cleaningNotificationError && !cleaningConfigError && !recurringFailed;
  return NextResponse.json(
    { cleaningNotifications, cleaningNotificationError, cleaningConfig, cleaningConfigError, recurring, recurringError, ok, processed, completed, failed, skipped },
    { status: ok ? 200 : 207 },
  );
}
