import 'server-only';
import { logger } from '@/lib/logger';
import {
  escapeQuickBooksQuery,
  loadQuickBooksConfig,
  quickBooksRequest,
  type QuickBooksConfig,
} from '@/lib/integrations/quickbooks-client';
import { daysOverdue, recordDunningEvent } from './dunning';
import { hasWorkforceFundingMarker } from './overdue-invoice-dunning';
import {
  LATE_FEE_ITEM_NAME,
  LATE_FEE_LINE_DESCRIPTION,
  TUITION_LATE_FEE_POLICY,
  tuitionLateFeeDecision,
} from './tuition-late-fee-policy';

export { LATE_FEE_ITEM_NAME, LATE_FEE_LINE_DESCRIPTION };

type Database = any;

/**
 * Tuition late fees, end to end (owner's tuition financing policy:
 * $50 per missed payment after a 7-day grace period — see
 * tuition-late-fee-policy.ts). Runs as a leg of the recurring billing
 * sweep, ahead of the dunning ladders so every notice and every student
 * surface quotes the same, fee-inclusive total:
 *
 *   1. A self-pay tuition invoice (QuickBooks, fulfillment
 *      'tuition_payment') still unpaid once its grace period has passed
 *      is assessed exactly one $50 fee. Workforce-funded amounts are
 *      never assessed.
 *   2. The fee is a real line on the QuickBooks invoice (sparse update
 *      with the invoice's SyncToken) and the platform ledger row's
 *      total is updated to match — never a note, never a side figure.
 *   3. The updated invoice is sent to the student through QuickBooks'
 *      own invoice send (the platform's normal invoice delivery).
 *   4. The assessment is claimed in the dunning ledger under a
 *      per-invoice dedupe key BEFORE the charge, and the QuickBooks
 *      invoice itself is checked for an existing fee line, so a fee is
 *      charged once per missed payment no matter how often the sweep
 *      runs. A failed attempt is recorded 'failed' and may be retried
 *      once per sweep, exactly like the dunning ladders.
 *
 * The access hold is NOT touched here: the hold engages on the existing
 * past-due rules (lib/billing/access-hold.ts). This machinery only makes
 * the amount owed true, visible, and delivered.
 */

export interface LateFeeOps {
  getInvoice: (providerInvoiceId: string) => Promise<any>;
  updateInvoice: (invoice: any) => Promise<any>;
  sendInvoice: (providerInvoiceId: string, email: string) => Promise<void>;
  ensureLateFeeItemId: () => Promise<string>;
}

async function defaultOps(db: Database, config: QuickBooksConfig): Promise<LateFeeOps> {
  let itemId: string | null = null;
  return {
    async getInvoice(providerInvoiceId: string) {
      const result = await quickBooksRequest<any>(
        db, config, `invoice/${encodeURIComponent(providerInvoiceId)}?include=invoiceLink`,
      );
      return result?.Invoice ?? null;
    },
    async updateInvoice(invoice: any) {
      const result = await quickBooksRequest<any>(db, config, 'invoice?operation=update', {
        method: 'POST',
        body: JSON.stringify(invoice),
      });
      return result?.Invoice ?? null;
    },
    async sendInvoice(providerInvoiceId: string, email: string) {
      await quickBooksRequest<any>(
        db, config,
        `invoice/${encodeURIComponent(providerInvoiceId)}/send?sendTo=${encodeURIComponent(email)}`,
        { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: '' },
      );
    },
    async ensureLateFeeItemId() {
      if (itemId) return itemId;
      const found = await quickBooksRequest<any>(
        db, config,
        `query?query=${encodeURIComponent(`select * from Item where Name = '${escapeQuickBooksQuery(LATE_FEE_ITEM_NAME)}' maxresults 1`)}`,
      );
      const existing = found?.QueryResponse?.Item?.[0];
      if (existing?.Id) { itemId = String(existing.Id); return itemId; }
      const income = await quickBooksRequest<any>(
        db, config,
        `query?query=${encodeURIComponent("select * from Account where AccountType = 'Income' maxresults 1")}`,
      );
      const incomeAccountId = income?.QueryResponse?.Account?.[0]?.Id;
      if (!incomeAccountId) throw new Error('QuickBooks needs an income account before the late-fee item can be created.');
      const created = await quickBooksRequest<any>(db, config, 'item', {
        method: 'POST',
        body: JSON.stringify({
          Name: LATE_FEE_ITEM_NAME,
          Type: 'Service',
          Description: LATE_FEE_LINE_DESCRIPTION,
          UnitPrice: TUITION_LATE_FEE_POLICY.lateFeeCents / 100,
          IncomeAccountRef: { value: incomeAccountId },
        }),
      });
      if (!created?.Item?.Id) throw new Error('QuickBooks late-fee item could not be created.');
      itemId = String(created.Item.Id);
      return itemId;
    },
  };
}

export function invoiceHasLateFeeLine(invoice: any): boolean {
  const lines = Array.isArray(invoice?.Line) ? invoice.Line : [];
  return lines.some((line: any) => {
    if (line?.DetailType !== 'SalesItemLineDetail') return false;
    const itemName = line?.SalesItemLineDetail?.ItemRef?.name;
    if (itemName === LATE_FEE_ITEM_NAME) return true;
    return typeof line?.Description === 'string' && line.Description.startsWith('Late fee');
  });
}

export async function assessTuitionLateFees(
  db: Database,
  options: { now?: Date; limit?: number; config?: QuickBooksConfig; ops?: LateFeeOps } = {},
): Promise<{ processed: number; assessed: number; sent: number; skipped: number; failed: number }> {
  const now = options.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const counts = { processed: 0, assessed: 0, sent: 0, skipped: 0, failed: 0 };

  const invoices = await db
    .from('billing_invoices')
    .select('id,billing_schedule_id,customer_email,total_cents,status,due_at,payment_url,fulfillment_type,fulfillment_payload,provider_invoice_id')
    .eq('provider', 'quickbooks')
    .eq('fulfillment_type', 'tuition_payment')
    .in('status', ['open', 'past_due'])
    .not('provider_invoice_id', 'is', null)
    .gt('total_cents', 0)
    .order('due_at', { ascending: true })
    .limit(options.limit ?? 100);
  if (invoices.error) throw new Error('Late-fee candidate invoices could not be loaded.');
  const rows: any[] = invoices.data ?? [];
  counts.processed = rows.length;
  if (!rows.length) return counts;

  // Workforce funding markers can also live on the owning schedule.
  const scheduleIds = [...new Set(rows.map((row) => row.billing_schedule_id).filter(Boolean))];
  const schedulePayloads = new Map<string, unknown>();
  if (scheduleIds.length) {
    const schedules = await db.from('billing_schedules').select('id,fulfillment_payload').in('id', scheduleIds);
    if (schedules.error) throw new Error('Late-fee invoice schedules could not be loaded.');
    for (const schedule of schedules.data ?? []) schedulePayloads.set(schedule.id, schedule.fulfillment_payload);
  }

  const eligible = rows.filter((invoice) => {
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(invoice.due_at ?? ''))) return false;
    if (hasWorkforceFundingMarker(invoice.fulfillment_payload)) return false;
    if (invoice.billing_schedule_id && hasWorkforceFundingMarker(schedulePayloads.get(invoice.billing_schedule_id))) return false;
    return tuitionLateFeeDecision({
      dueDate: String(invoice.due_at).slice(0, 10),
      asOfDate: today,
      outstandingCents: Number(invoice.total_cents),
    }).lateFeeCents > 0;
  });
  counts.skipped += rows.length - eligible.length;
  if (!eligible.length) return counts;

  const config = options.config ?? (await loadQuickBooksConfig(db));
  const ops = options.ops ?? (await defaultOps(db, config));
  const feeDollars = TUITION_LATE_FEE_POLICY.lateFeeCents / 100;

  for (const invoice of eligible) {
    const dedupeKey = `late-fee:${invoice.id}`;
    try {
      const existing = await db.from('billing_dunning_events').select('id,status')
        .eq('dedupe_key', dedupeKey).maybeSingle();
      if (existing.error) throw new Error('Late-fee ledger could not be read.');
      if (existing.data && existing.data.status !== 'failed') { counts.skipped += 1; continue; }
      if (existing.data?.status === 'failed') {
        await db.from('billing_dunning_events').delete().eq('id', existing.data.id);
      }

      const qbInvoice = await ops.getInvoice(String(invoice.provider_invoice_id));
      if (!qbInvoice || String(qbInvoice.Id) !== String(invoice.provider_invoice_id)) {
        throw new Error('QuickBooks invoice readback mismatch.');
      }
      if (typeof qbInvoice.Balance === 'number' && qbInvoice.Balance <= 0) {
        // Paid in QuickBooks since the ledger row was written; the ledger
        // sync reconciles the row — never fee a settled invoice.
        counts.skipped += 1; continue;
      }
      const recipient = invoice.customer_email || qbInvoice.BillEmail?.Address || null;

      if (invoiceHasLateFeeLine(qbInvoice)) {
        // The fee already reached QuickBooks (an earlier attempt charged
        // it but failed before recording). Reconcile the ledger total to
        // QuickBooks and deliver the invoice; never charge twice.
        const qbTotalCents = Math.round(Number(qbInvoice.TotalAmt) * 100);
        if (Number.isSafeInteger(qbTotalCents) && qbTotalCents !== Number(invoice.total_cents)) {
          await db.from('billing_invoices')
            .update({ total_cents: qbTotalCents, provider_payload: qbInvoice, updated_at: now.toISOString() })
            .eq('id', invoice.id).eq('total_cents', invoice.total_cents);
        }
        let delivered = false;
        if (recipient) {
          try { await ops.sendInvoice(String(invoice.provider_invoice_id), recipient); delivered = true; } catch { delivered = false; }
        }
        await recordDunningEvent(db, {
          scheduleId: invoice.billing_schedule_id ?? null,
          invoiceId: invoice.id,
          stage: 'late_fee',
          status: delivered ? 'sent' : 'recorded',
          recipientEmail: recipient,
          detail: `Late fee of $${feeDollars.toFixed(2)} was already on the QuickBooks invoice; ledger total reconciled${delivered ? '; updated invoice sent to the student' : '; invoice send needs retry'}.`,
          dedupeKey,
        });
        counts.assessed += 1;
        if (delivered) counts.sent += 1;
        continue;
      }

      const itemId = await ops.ensureLateFeeItemId();
      const lines = Array.isArray(qbInvoice.Line) ? qbInvoice.Line : [];
      const chargeableLines = lines.filter((line: any) => line?.DetailType !== 'SubTotalLineDetail');
      const updated = await ops.updateInvoice({
        Id: qbInvoice.Id,
        SyncToken: qbInvoice.SyncToken,
        sparse: true,
        Line: [
          ...chargeableLines,
          {
            DetailType: 'SalesItemLineDetail',
            Amount: feeDollars,
            Description: LATE_FEE_LINE_DESCRIPTION,
            SalesItemLineDetail: {
              ItemRef: { value: itemId, name: LATE_FEE_ITEM_NAME },
              Qty: 1,
              UnitPrice: feeDollars,
              TaxCodeRef: { value: 'NON' },
            },
          },
        ],
      });
      if (!updated || String(updated.Id) !== String(invoice.provider_invoice_id)) {
        throw new Error('QuickBooks invoice update readback mismatch.');
      }
      const newTotalCents = Math.round(Number(updated.TotalAmt) * 100);
      if (!Number.isSafeInteger(newTotalCents) || newTotalCents !== Number(invoice.total_cents) + TUITION_LATE_FEE_POLICY.lateFeeCents) {
        throw new Error('QuickBooks invoice total did not increase by exactly the late fee.');
      }
      const saved = await db.from('billing_invoices')
        .update({
          total_cents: newTotalCents,
          status: invoice.status === 'open' ? 'past_due' : invoice.status,
          provider_payload: updated,
          ...(updated.InvoiceLink ? { payment_url: updated.InvoiceLink } : {}),
          updated_at: now.toISOString(),
        })
        .eq('id', invoice.id)
        .eq('total_cents', invoice.total_cents)
        .select('id')
        .maybeSingle();
      if (saved.error) throw new Error(saved.error.message);
      if (!saved.data) throw new Error('Invoice changed during late-fee assessment.');

      let delivered = false;
      if (recipient) {
        try { await ops.sendInvoice(String(invoice.provider_invoice_id), recipient); delivered = true; } catch { delivered = false; }
      }
      await recordDunningEvent(db, {
        scheduleId: invoice.billing_schedule_id ?? null,
        invoiceId: invoice.id,
        stage: 'late_fee',
        status: delivered ? 'sent' : 'recorded',
        recipientEmail: recipient,
        detail: `Late fee of $${feeDollars.toFixed(2)} added ${daysOverdue(invoice.due_at, now)} days after the due date (7-day grace passed); new invoice total $${(newTotalCents / 100).toFixed(2)}${delivered ? '; updated invoice sent to the student via QuickBooks' : '; invoice send needs retry'}.`,
        dedupeKey,
      });
      counts.assessed += 1;
      if (delivered) counts.sent += 1;
    } catch (cause) {
      counts.failed += 1;
      try {
        await recordDunningEvent(db, {
          scheduleId: invoice.billing_schedule_id ?? null,
          invoiceId: invoice.id,
          stage: 'late_fee',
          status: 'failed',
          recipientEmail: invoice.customer_email ?? null,
          detail: cause instanceof Error ? cause.message : 'Late-fee assessment failed',
          dedupeKey,
        });
      } catch { /* the retry ledger is best-effort on the failure path */ }
      logger.error('[late-fees] assessment failed', cause, { invoiceId: invoice.id });
    }
  }
  return counts;
}
