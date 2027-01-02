import 'server-only';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/email/sendgrid';
import { daysOverdue, recordDunningEvent, SUBSCRIPTION_FULFILLMENT_TYPES } from './dunning';

/**
 * Overdue-invoice dunning for REAL issued invoices that no subscription
 * schedule owns (Dec 27, 2026 — money-truth build; authenticity audit §2).
 *
 * The renewal dunning in dunning.ts only ever saw schedule-linked
 * subscription invoices, so the platform's actual open invoices — tuition
 * installments and one-off app/course invoices — sat overdue forever:
 * billing_dunning_events held only paypal_not_configured stubs and not
 * one invoice-linked reminder had ever been sent. This ladder is the
 * missing half, and it is PROSPECTIVE: it applies to invoices as they
 * come due from the day it shipped. (The stale overdue set that existed
 * before was voided by the owner's direct order on Dec 27, 2026 and is
 * never dunned.)
 *
 * Ladder, by whole days past the invoice due date:
 *   day 0   due_notice — the invoice is due today / now past due
 *   day 7   overdue_7  — first follow-up
 *   day 14  overdue_14 — second follow-up
 *   day 30  overdue_30 — final notice in this ladder
 * Every attempt is written to billing_dunning_events as a real
 * invoice-linked row (dedupe key per invoice+stage, so the 5-minute
 * sweep can run safely without re-sending). The ladder stops the moment
 * the invoice leaves open/past_due — paid or void invoices are never
 * selected again.
 *
 * Owner's funding rules: dunning applies only to amounts the customer
 * personally owes. Workforce-funded paths (WIOA / WorkOne / WRG / agency
 * voucher) are never dunned — an invoice carrying a workforce funding
 * marker in its fulfillment payload (or its schedule's) is skipped.
 * Subscription-renewal invoices stay with the renewal ladder in
 * dunning.ts so no invoice is ever dunned twice.
 */
export const INVOICE_DUNNING_STAGES = [
  { stage: 'due_notice', afterDays: 0 },
  { stage: 'overdue_7', afterDays: 7 },
  { stage: 'overdue_14', afterDays: 14 },
  { stage: 'overdue_30', afterDays: 30 },
] as const;
export type InvoiceDunningStage = (typeof INVOICE_DUNNING_STAGES)[number]['stage'];

const WORKFORCE_FUNDING_MARKERS = new Set([
  'wioa', 'workone', 'work_one', 'wrg', 'workforce', 'agency', 'voucher',
  'voc_rehab', 'vocational_rehabilitation', 'state_funded', 'grant_funded',
]);

export function hasWorkforceFundingMarker(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const record = payload as Record<string, unknown>;
  for (const key of ['funding_path', 'funding_type', 'funding_source', 'funding', 'payer_type']) {
    const value = record[key];
    if (typeof value === 'string' && WORKFORCE_FUNDING_MARKERS.has(value.trim().toLowerCase())) return true;
  }
  return false;
}

export function invoiceDunningStageFor(overdueDays: number): InvoiceDunningStage | null {
  let current: InvoiceDunningStage | null = null;
  for (const entry of INVOICE_DUNNING_STAGES) {
    if (overdueDays >= entry.afterDays) current = entry.stage;
  }
  return current;
}

function nextStageAt(dueAt: string, stage: InvoiceDunningStage): string | null {
  const index = INVOICE_DUNNING_STAGES.findIndex((entry) => entry.stage === stage);
  const next = INVOICE_DUNNING_STAGES[index + 1];
  if (!next) return null;
  const due = Date.parse(`${String(dueAt).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(due)) return null;
  return new Date(due + next.afterDays * 86_400_000).toISOString();
}

type SendFn = (options: { to: string; subject: string; text: string }) => Promise<{ success: boolean; error?: string }>;

function money(cents: number): string {
  return `$${(Number(cents) / 100).toFixed(2)}`;
}

const stageCopy: Record<InvoiceDunningStage, (amount: string, dueDate: string, payLine: string) => { subject: string; text: string }> = {
  due_notice: (amount, dueDate, payLine) => ({
    subject: `Your Elevate invoice of ${amount} is due`,
    text: `Your Elevate invoice of ${amount} was due on ${dueDate} and is now awaiting payment. ${payLine} If you have already paid, please disregard this notice.`,
  }),
  overdue_7: (amount, dueDate, payLine) => ({
    subject: `Reminder: your Elevate invoice of ${amount} is past due`,
    text: `Our records show your Elevate invoice of ${amount}, due on ${dueDate}, is still unpaid. ${payLine} If you have already paid, please disregard this notice. If you are having difficulty paying, contact us so we can help with a plan.`,
  }),
  overdue_14: (amount, dueDate, payLine) => ({
    subject: `Second reminder: Elevate invoice of ${amount} past due`,
    text: `Your Elevate invoice of ${amount}, due on ${dueDate}, remains unpaid two weeks past its due date. ${payLine} Please arrange payment promptly, or contact us to discuss your options. If you have already paid, please disregard this notice.`,
  }),
  overdue_30: (amount, dueDate, payLine) => ({
    subject: `Final notice: Elevate invoice of ${amount} is 30 days past due`,
    text: `Your Elevate invoice of ${amount}, due on ${dueDate}, is now 30 days past due. ${payLine} Please pay or contact us right away so we can resolve this together. If you have already paid, please disregard this notice.`,
  }),
};

export async function processOverdueInvoices(
  db: any,
  options: { now?: Date; send?: SendFn; limit?: number } = {},
): Promise<{ processed: number; notified: number; skipped: number; failed: number }> {
  const now = options.now ?? new Date();
  const send: SendFn = options.send ?? ((opts) => sendEmail({ ...opts, html: `<pre>${opts.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</pre>` }));
  const today = now.toISOString().slice(0, 10);

  // Only real issued invoices: a provider invoice id means the invoice
  // actually reached QuickBooks and the customer. Issuance failures
  // (status 'failed', no provider id) never billed anyone and are not
  // dunned. Zero-amount rows owe nothing.
  const invoices = await db
    .from('billing_invoices')
    .select('id,billing_schedule_id,customer_email,total_cents,status,due_at,payment_url,fulfillment_type,fulfillment_payload')
    .in('status', ['open', 'past_due'])
    .not('provider_invoice_id', 'is', null)
    .gt('total_cents', 0)
    .lte('due_at', today)
    .order('due_at', { ascending: true })
    .limit(options.limit ?? 100);
  if (invoices.error) throw new Error('Overdue invoices could not be loaded.');

  // Funding markers can also live on the owning schedule's payload.
  const rows: any[] = invoices.data || [];
  const scheduleIds = [...new Set(rows.map((row) => row.billing_schedule_id).filter(Boolean))];
  const schedulePayloads = new Map<string, unknown>();
  if (scheduleIds.length) {
    const schedules = await db
      .from('billing_schedules')
      .select('id,fulfillment_payload')
      .in('id', scheduleIds);
    if (schedules.error) throw new Error('Invoice schedules could not be loaded.');
    for (const schedule of schedules.data || []) schedulePayloads.set(schedule.id, schedule.fulfillment_payload);
  }

  let notified = 0; let skipped = 0; let failed = 0;
  for (const invoice of rows) {
    try {
      // Subscription renewals belong to the renewal ladder (dunning.ts);
      // never dun the same invoice from two ladders.
      if (invoice.billing_schedule_id
        && (SUBSCRIPTION_FULFILLMENT_TYPES as readonly string[]).includes(invoice.fulfillment_type)) {
        skipped += 1; continue;
      }
      // Workforce-funded amounts are never dunned (owner's rule).
      if (hasWorkforceFundingMarker(invoice.fulfillment_payload)
        || (invoice.billing_schedule_id && hasWorkforceFundingMarker(schedulePayloads.get(invoice.billing_schedule_id)))) {
        skipped += 1; continue;
      }

      const overdue = daysOverdue(invoice.due_at, now);
      const stage = invoiceDunningStageFor(overdue);
      if (!stage) { skipped += 1; continue; }

      const dedupeKey = `invoice-dunning:${invoice.id}:${stage}`;
      const existing = await db.from('billing_dunning_events').select('id,status')
        .eq('dedupe_key', dedupeKey).maybeSingle();
      if (existing.error) throw new Error('Dunning ledger could not be read.');
      if (existing.data && existing.data.status !== 'failed') { skipped += 1; continue; }
      if (existing.data?.status === 'failed') {
        // One row per invoice+stage: a failed send is retried by replacing
        // its row on a later sweep, exactly like the renewal ladder.
        await db.from('billing_dunning_events').delete().eq('id', existing.data.id);
      }

      const payLine = typeof invoice.payment_url === 'string' && invoice.payment_url.startsWith('https://')
        ? `Pay securely here: ${invoice.payment_url}`
        : 'Sign in to your billing page to pay the open invoice.';
      const copy = stageCopy[stage](money(invoice.total_cents), String(invoice.due_at).slice(0, 10), payLine);
      const recipient = invoice.customer_email;
      const sent = recipient
        ? await send({ to: recipient, subject: copy.subject, text: copy.text })
        : { success: false, error: 'No recipient email' };
      await recordDunningEvent(db, {
        scheduleId: invoice.billing_schedule_id ?? null,
        invoiceId: invoice.id,
        stage,
        status: sent.success ? 'sent' : 'failed',
        recipientEmail: recipient ?? null,
        detail: sent.success ? `${overdue} days overdue` : (sent.error || 'Email delivery failed'),
        nextAttemptAt: nextStageAt(invoice.due_at, stage),
        dedupeKey,
      });
      if (sent.success) notified += 1; else failed += 1;

      if (sent.success && invoice.status === 'open') {
        await db.from('billing_invoices')
          .update({ status: 'past_due', updated_at: now.toISOString() })
          .eq('id', invoice.id).eq('status', 'open');
      }
    } catch (cause) {
      failed += 1;
      logger.error('[invoice-dunning] overdue invoice handling failed', cause, { invoiceId: invoice.id });
    }
  }
  return { processed: rows.length, notified, skipped, failed };
}
