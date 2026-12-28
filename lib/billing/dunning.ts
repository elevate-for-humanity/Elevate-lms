import 'server-only';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/email/sendgrid';

/**
 * Failed-renewal dunning for subscription schedules (QuickBooks manual
 * invoices; PayPal automatic agreements report their own state and are
 * never dunned as if an invoice had failed).
 *
 * Stages, by whole days past the invoice due date:
 *   day 1  reminder        — plain notice with the pay link
 *   day 3  retry           — second notice; benefits continue in grace
 *   day 7  grace           — final grace warning (grace ends day 10)
 *   day 10 suspension      — schedule paused + dunning_status='suspended';
 *                            paid access already ends at period end because
 *                            renewal fulfillment only runs on verified payment
 * Every attempt is written to billing_dunning_events (retry ledger) with a
 * dedupe key per schedule+invoice+stage, so the 5-minute cron sweeper can
 * run this safely without re-sending. A paid invoice clears dunning state.
 */
export const DUNNING_STAGES = [
  { stage: 'reminder', afterDays: 1 },
  { stage: 'retry', afterDays: 3 },
  { stage: 'grace', afterDays: 7 },
  { stage: 'suspension', afterDays: 10 },
] as const;
export type DunningStage = (typeof DUNNING_STAGES)[number]['stage'];

export const SUBSCRIPTION_FULFILLMENT_TYPES = [
  'platform_subscription',
  'individual_app_subscription',
  'course_builder_subscription',
  'host_shop_subscription',
  'cleaning_membership',
  'store_subscription_renewal',
] as const;

export function dunningStageFor(daysOverdue: number): DunningStage | null {
  let current: DunningStage | null = null;
  for (const entry of DUNNING_STAGES) if (daysOverdue >= entry.afterDays) current = entry.stage;
  return current;
}

export function daysOverdue(dueAt: string, now: Date): number {
  const due = Date.parse(`${String(dueAt).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(due)) return -1;
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  return Math.floor((today - due) / 86_400_000);
}

type SendFn = (options: { to: string; subject: string; text: string }) => Promise<{ success: boolean; error?: string }>;

const stageCopy: Record<DunningStage, (name: string, payLine: string) => { subject: string; text: string }> = {
  reminder: (name, payLine) => ({
    subject: `Your ${name} renewal invoice is due`,
    text: `Your ${name} renewal invoice is now due. ${payLine} Your current paid period is unchanged.`,
  }),
  retry: (name, payLine) => ({
    subject: `Reminder: ${name} renewal still unpaid`,
    text: `We have not received payment for your ${name} renewal yet. ${payLine} Benefits continue during the grace period; they end when your paid period ends if the renewal stays unpaid.`,
  }),
  grace: (name, payLine) => ({
    subject: `Final grace period: ${name} renewal`,
    text: `Your ${name} renewal is in its final grace period. ${payLine} If it remains unpaid, future renewal invoices will be suspended and benefits will not renew.`,
  }),
  suspension: (name, payLine) => ({
    subject: `${name} renewal suspended for non-payment`,
    text: `Your ${name} renewal was not paid during the grace period, so future renewal invoices are suspended. ${payLine} Paying the open invoice restarts your subscription; no new charge was made automatically.`,
  }),
};

export async function recordDunningEvent(db: any, event: {
  /** Null for invoice-level dunning (no schedule owns the invoice). */
  scheduleId: string | null;
  invoiceId?: string | null;
  stage: string;
  status: 'sent' | 'failed' | 'recorded' | 'not_configured';
  recipientEmail?: string | null;
  detail?: string | null;
  nextAttemptAt?: string | null;
  dedupeKey: string;
}): Promise<boolean> {
  const inserted = await db.from('billing_dunning_events').insert({
    billing_schedule_id: event.scheduleId,
    billing_invoice_id: event.invoiceId ?? null,
    stage: event.stage,
    status: event.status,
    channel: event.status === 'sent' || event.status === 'failed' ? 'email' : 'system',
    recipient_email: event.recipientEmail ?? null,
    detail: event.detail ? String(event.detail).slice(0, 1000) : null,
    next_attempt_at: event.nextAttemptAt ?? null,
    dedupe_key: event.dedupeKey,
  }).select('id').maybeSingle();
  if (inserted.error) {
    // Unique dedupe_key: this stage was already handled for this invoice.
    if (String(inserted.error.code) === '23505' || /duplicate|unique/i.test(String(inserted.error.message))) return false;
    throw new Error('Dunning ledger could not be written.');
  }
  return Boolean(inserted.data);
}

export async function processFailedRenewals(
  db: any,
  options: { now?: Date; send?: SendFn; limit?: number } = {},
): Promise<{ processed: number; notified: number; suspended: number; skipped: number; failed: number }> {
  const now = options.now ?? new Date();
  const send: SendFn = options.send ?? ((opts) => sendEmail({ ...opts, html: `<pre>${opts.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</pre>` }));
  const today = now.toISOString().slice(0, 10);
  const invoices = await db
    .from('billing_invoices')
    .select('id,billing_schedule_id,customer_email,total_cents,status,due_at,payment_url,fulfillment_type')
    .eq('provider', 'quickbooks')
    .in('status', ['open', 'past_due', 'failed'])
    .in('fulfillment_type', [...SUBSCRIPTION_FULFILLMENT_TYPES])
    .not('billing_schedule_id', 'is', null)
    .lt('due_at', today)
    .order('due_at', { ascending: true })
    .limit(options.limit ?? 100);
  if (invoices.error) throw new Error('Failed-renewal invoices could not be loaded.');

  let notified = 0; let suspended = 0; let skipped = 0; let failed = 0;
  for (const invoice of invoices.data || []) {
    try {
      const overdue = daysOverdue(invoice.due_at, now);
      const stage = dunningStageFor(overdue);
      if (!stage) { skipped += 1; continue; }
      const scheduleResult = await db
        .from('billing_schedules')
        .select('id,status,product_name,customer_email,collection_mode,dunning_status')
        .eq('id', invoice.billing_schedule_id)
        .maybeSingle();
      if (scheduleResult.error || !scheduleResult.data) { skipped += 1; continue; }
      const schedule = scheduleResult.data;
      if (schedule.status === 'canceled' || schedule.status === 'completed') { skipped += 1; continue; }
      // Automatic PayPal collection is reconciled by the PayPal sync, never
      // dunned as a failed manual invoice.
      if (schedule.collection_mode === 'automatic') { skipped += 1; continue; }

      const dedupeKey = `dunning:${schedule.id}:${invoice.id}:${stage}`;
      const existing = await db.from('billing_dunning_events').select('id,status')
        .eq('dedupe_key', dedupeKey).maybeSingle();
      if (existing.error) throw new Error('Dunning ledger could not be read.');
      if (existing.data && existing.data.status !== 'failed') { skipped += 1; continue; }
      if (existing.data?.status === 'failed') {
        // Retry a failed notification at most once per sweep cycle; the
        // ledger row is updated in place so retries stay one row per stage.
        await db.from('billing_dunning_events').delete().eq('id', existing.data.id);
      }

      const payLine = typeof invoice.payment_url === 'string' && invoice.payment_url.startsWith('https://')
        ? `Pay securely here: ${invoice.payment_url}`
        : 'Sign in to your billing page to pay the open invoice.';
      const copy = stageCopy[stage](schedule.product_name || 'Elevate subscription', payLine);
      const recipient = invoice.customer_email || schedule.customer_email;
      const sent = recipient ? await send({ to: recipient, subject: copy.subject, text: copy.text }) : { success: false, error: 'No recipient email' };
      await recordDunningEvent(db, {
        scheduleId: schedule.id,
        invoiceId: invoice.id,
        stage,
        status: sent.success ? 'sent' : 'failed',
        recipientEmail: recipient ?? null,
        detail: sent.success ? `${overdue} days overdue` : (sent.error || 'Email delivery failed'),
        dedupeKey,
      });
      if (sent.success) notified += 1; else failed += 1;

      const graceEnds = new Date(Date.parse(`${String(invoice.due_at).slice(0, 10)}T00:00:00Z`) + 10 * 86_400_000).toISOString();
      const update: Record<string, unknown> = {
        dunning_status: stage === 'suspension' ? 'suspended' : 'grace',
        grace_ends_at: graceEnds,
        last_dunning_at: now.toISOString(),
        updated_at: now.toISOString(),
      };
      if (stage === 'suspension') {
        update.status = 'paused';
        update.suspended_at = now.toISOString();
        suspended += 1;
      }
      const saved = await db.from('billing_schedules').update(update).eq('id', schedule.id).select('id').maybeSingle();
      if (saved.error || !saved.data) throw new Error('Dunning state could not be saved on the schedule.');
      if (invoice.status === 'open') {
        await db.from('billing_invoices').update({ status: 'past_due', updated_at: now.toISOString() }).eq('id', invoice.id).eq('status', 'open');
      }
    } catch (cause) {
      failed += 1;
      logger.error('[billing-dunning] renewal handling failed', cause, { invoiceId: invoice.id });
    }
  }
  return { processed: (invoices.data || []).length, notified, suspended, skipped, failed };
}

/** A verified renewal payment clears grace/suspension bookkeeping. */
export async function clearDunningForSchedule(db: any, scheduleId: string): Promise<void> {
  const saved = await db.from('billing_schedules')
    .update({ dunning_status: 'none', grace_ends_at: null, suspended_at: null, updated_at: new Date().toISOString() })
    .eq('id', scheduleId).neq('dunning_status', 'none').select('id').maybeSingle();
  if (saved.error) throw new Error('Dunning state could not be cleared after payment.');
}
