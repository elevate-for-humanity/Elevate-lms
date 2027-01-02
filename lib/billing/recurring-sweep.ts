import 'server-only';
import { generateDueBillingInvoices } from './handlers/generate-billing-invoices';
import { processFailedRenewals, recordDunningEvent } from './dunning';
import { processOverdueInvoices } from './overdue-invoice-dunning';
import { assessTuitionLateFees } from './late-fees';
import { logger } from '@/lib/logger';

/**
 * One recurring-billing sweep, wired into the already-scheduled
 * process-billing-fulfillment cron (every 5 minutes) so recurring billing
 * actually runs without a workflow-file change:
 *  1. generate due QuickBooks manual renewal invoices (idempotent, daily
 *     retry gate on failure),
 *  2. assess tuition late fees on grace-expired self-pay invoices
 *     ($50 per missed payment, added as a real QuickBooks invoice line
 *     and sent to the student — lib/billing/late-fees.ts),
 *  3. dun failed renewals (reminder/retry/grace/suspension + ledger),
 *  3. dun real overdue invoices that no schedule owns (due date, +7,
 *     +14, +30 ladder in overdue-invoice-dunning.ts, invoice-linked
 *     ledger rows; workforce-funded invoices are never dunned),
 *  4. report automatic PayPal schedules honestly: a schedule with no
 *     approved PayPal agreement is 'not_configured' — recorded once per
 *     week in the ledger, never silently treated as collecting, and never
 *     provisioned here (PayPal setup requires the signed recurring release
 *     and payer approval through the existing admin flow).
 * Each leg is isolated: one leg failing never blocks the others.
 */
export async function runRecurringBillingSweep(db: any, options: { now?: Date } = {}) {
  const now = options.now ?? new Date();
  const result: Record<string, unknown> = {};
  let ok = true;

  try {
    result.invoices = await generateDueBillingInvoices(db, { now });
    if ((result.invoices as any).failed) ok = false;
  } catch (cause) {
    ok = false;
    result.invoices = { error: 'Renewal invoice generation needs review.' };
    logger.error('[recurring-sweep] invoice generation failed', cause);
  }

  try {
    // Late fees land BEFORE the dunning ladders so every reminder, the
    // student billing display, and the hold math quote the same
    // fee-inclusive total (owner's tuition financing policy: $50 per
    // missed payment after the 7-day grace period).
    result.lateFees = await assessTuitionLateFees(db, { now });
    if ((result.lateFees as any).failed) ok = false;
  } catch (cause) {
    ok = false;
    result.lateFees = { error: 'Tuition late-fee assessment needs review.' };
    logger.error('[recurring-sweep] late-fee assessment failed', cause);
  }

  try {
    result.dunning = await processFailedRenewals(db, { now });
    if ((result.dunning as any).failed) ok = false;
  } catch (cause) {
    ok = false;
    result.dunning = { error: 'Failed-renewal dunning needs review.' };
    logger.error('[recurring-sweep] dunning failed', cause);
  }

  try {
    result.paypal = await reportPayPalNotConfigured(db, now);
  } catch (cause) {
    ok = false;
    result.paypal = { error: 'PayPal schedule reporting needs review.' };
    logger.error('[recurring-sweep] PayPal reporting failed', cause);
  }

  try {
    result.overdueInvoices = await processOverdueInvoices(db, { now });
    if ((result.overdueInvoices as any).failed) ok = false;
  } catch (cause) {
    ok = false;
    result.overdueInvoices = { error: 'Overdue-invoice dunning needs review.' };
    logger.error('[recurring-sweep] overdue-invoice dunning failed', cause);
  }

  return { ok, ...result };
}

export async function reportPayPalNotConfigured(db: any, now = new Date()) {
  const schedules = await db
    .from('billing_schedules')
    .select('id,status,provider_status,provider_subscription_id,customer_email,next_invoice_date')
    .eq('collection_mode', 'automatic')
    .eq('collection_provider', 'paypal')
    .in('status', ['active', 'paused'])
    .limit(250);
  if (schedules.error) throw new Error('PayPal schedules could not be loaded.');
  const rows = schedules.data || [];
  const notConfigured = rows.filter(
    (row: any) => !row.provider_subscription_id || row.provider_status === 'not_configured',
  );
  const approvalPending = rows.filter(
    (row: any) => row.provider_subscription_id && row.provider_status === 'approval_pending',
  );
  const weekKey = `${now.toISOString().slice(0, 4)}-W${String(Math.ceil(
    ((now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7,
  )).padStart(2, '0')}`;
  let recorded = 0;
  for (const row of notConfigured) {
    const wrote = await recordDunningEvent(db, {
      scheduleId: row.id,
      stage: 'paypal_not_configured',
      status: 'not_configured',
      recipientEmail: row.customer_email ?? null,
      detail: 'Automatic PayPal collection is not configured: no approved PayPal agreement is linked. Signed recurring release and payer approval are required before collection can start.',
      dedupeKey: `paypal-not-configured:${row.id}:${weekKey}`,
    });
    if (wrote) recorded += 1;
  }
  return {
    automaticSchedules: rows.length,
    notConfigured: notConfigured.length,
    approvalPending: approvalPending.length,
    recorded,
    status: notConfigured.length ? 'not_configured' : 'configured',
  };
}
