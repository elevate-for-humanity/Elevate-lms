import { processCleaningOutbox } from '@/lib/cleaning/outbox';
import { NextRequest, NextResponse } from 'next/server';
import { fulfillPaidBillingInvoice } from '@/lib/billing/fulfillment';
import { recordStoreSubscriptionPayment } from '@/lib/store/subscription-ledger';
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
  invoiceIds?: string[],
): Promise<BillingFulfillmentProcessingResult> {
  // A learner refresh must never spend attempts on other customers' jobs.
  // Only the scheduled sweeper owns retries. Duplicate callbacks get no retry.
  if (invoiceIds?.length === 0) return { processed: 0, completed: 0, failed: 0, skipped: 0 };
  let query = db
    .from('billing_fulfillment_jobs')
    .select('id,billing_invoice_id,fulfillment_type,payload,attempts')
    .in('status', invoiceIds ? ['pending'] : ['pending', 'failed'])
    .lt('attempts', 5);
  if (invoiceIds) query = query.in('billing_invoice_id', invoiceIds);
  const { data: jobs, error } = await query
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
      .eq('attempts', job.attempts)
      .in('status', invoiceIds ? ['pending'] : ['pending', 'failed'])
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
    let delivered = false;
    try {
      const invoice = await db
        .from('billing_invoices')
        .select('status,fulfillment_type,fulfillment_payload,paid_at,customer_email,total_cents,customer_external_key')
        .eq('id', job.billing_invoice_id)
        .maybeSingle();
      if (
        invoice.error ||
        invoice.data?.status !== 'paid' ||
        invoice.data?.fulfillment_type !== job.fulfillment_type
      )
        throw new Error('Paid invoice delivery could not be verified.');
      if (job.fulfillment_type === 'program_enrollment') {
        const payload = invoice.data.fulfillment_payload as Record<string, unknown> | null;
        if (!invoice.data.paid_at || !payload?.student_id || !payload.enrollment_id ||
            invoice.data.customer_external_key !== 'user:' + payload.student_id ||
            !Number.isSafeInteger(Number(payload.amount_cents)) || Number(payload.amount_cents) <= 0 ||
            Number(invoice.data.total_cents) !== Number(payload.amount_cents)) {
          throw new Error('Program payment identity or amount could not be verified.');
        }
      }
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
        const schedule = await db.rpc('schedule_paid_store_subscription', { p_invoice_id: job.billing_invoice_id });
        if (schedule.error || !schedule.data) {
          throw new Error(schedule.error?.message || 'Paid subscription renewal scheduling could not be verified.');
        }
      }
      delivered = true;
      const saved = await db
        .from('billing_fulfillment_jobs')
        .update({ status: 'completed', last_error: null, updated_at: new Date().toISOString() })
        .eq('id', job.id).eq('status', 'processing').eq('attempts', job.attempts + 1)
        .select('id').maybeSingle();
      if (saved.error || saved.data?.id !== job.id) {
        const receipt = await db.from('billing_fulfillment_jobs').select('id,status,attempts')
          .eq('id', job.id).eq('billing_invoice_id', job.billing_invoice_id).maybeSingle();
        if (receipt.error || receipt.data?.id !== job.id || receipt.data.status !== 'completed' ||
            receipt.data.attempts !== job.attempts + 1) {
          throw new Error('Delivery completed but its status could not be confirmed.');
        }
      }
      completed += 1;
    } catch (cause) {
      failed += 1;
      const message = cause instanceof Error ? cause.message : String(cause);
      logger.error('[billing-fulfillment] job failed', cause, {
        jobId: job.id,
        type: job.fulfillment_type,
      });
      // A lost acknowledgement can mean the write already committed.
      // Never turn a successful delivery back into a retryable failure.
      if (delivered) continue;
      const failure = await db
        .from('billing_fulfillment_jobs')
        .update({
          status: 'failed',
          last_error: message.slice(0, 1000),
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id).eq('status', 'processing').eq('attempts', job.attempts + 1)
        .select('id').maybeSingle();
      if (failure.error || failure.data?.id !== job.id) {
        logger.error('[billing-fulfillment] failure state not confirmed', failure.error, { jobId: job.id });
      }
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
  // Notification failure is reported separately; unrelated paid deliveries retain their own result.
  return NextResponse.json(
    { cleaningNotifications, cleaningNotificationError, ok: failed === 0 && !cleaningNotificationError, processed, completed, failed, skipped },
    { status: failed || cleaningNotificationError ? 207 : 200 },
  );
}
