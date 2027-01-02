import 'server-only';
import { logger } from '@/lib/logger';
import {
  escapeQuickBooksQuery,
  loadQuickBooksConfig,
  quickBooksRequest,
  type QuickBooksConfig,
} from '@/lib/integrations/quickbooks-client';
import { normalizeQuickBooksInvoiceStatus } from './quickbooks-webhook';

type Database = any;

/**
 * QuickBooks → platform ledger reconciliation (root fix, Jan 2, 2027).
 *
 * QuickBooks is the billing system of record, but until now the platform
 * ledger (billing_invoices) only ever learned about invoices the platform
 * itself issued or that a webhook event named — and the webhook only
 * *updates* rows that already exist. An invoice created directly in
 * QuickBooks (owner corrections, staff-issued weekly installments) never
 * entered the ledger at all: its payments were invisible to the ledger,
 * to the past-due counts, to the student billing display, and to the
 * access-hold release check. That is exactly how a student who had paid
 * every invoice in QuickBooks stayed locked out — the ledger said the
 * money was never received because the ledger had never seen the
 * invoices (Angel Damian-Martinez, Jan 1–2, 2027; the same failure had
 * already hit Danielle Kulcsar on Jan 1).
 *
 * This sync closes the gap for every student, not one record at a time:
 * for each QuickBooks customer mapped to a platform user it reads the
 * customer's full QuickBooks invoice list and reconciles the ledger to
 * QuickBooks truth — importing missing invoices as paid/open/void per
 * their QuickBooks balance, and correcting tracked rows whose status or
 * total no longer matches QuickBooks. It runs inside the daily
 * payment-monitoring cron ahead of the hold-release sweep, so a release
 * decision is always made on reconciled records.
 */

export interface QuickBooksLedgerSyncResult {
  customers: number;
  imported: number;
  updated: number;
  unchanged: number;
  failed: number;
}

interface CustomerMapping {
  quickBooksCustomerId: string;
  userId: string;
  email: string | null;
}

/** Distinct QuickBooks customers already mapped to platform users. */
export async function loadQuickBooksCustomerMappings(
  db: Database,
  limit = 100,
): Promise<CustomerMapping[]> {
  const { data, error } = await db
    .from('billing_invoices')
    .select('customer_external_key, customer_email, provider_payload')
    .eq('provider', 'quickbooks')
    .not('provider_payload', 'is', null)
    .not('customer_external_key', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) throw new Error('QuickBooks customer mappings could not be loaded.');
  const mappings = new Map<string, CustomerMapping>();
  for (const row of data ?? []) {
    const key = row.customer_external_key as string | null;
    if (!key || !key.startsWith('user:')) continue;
    const customerId = (row.provider_payload as any)?.CustomerRef?.value;
    if (typeof customerId !== 'string' || !customerId) continue;
    if (!mappings.has(customerId)) {
      mappings.set(customerId, {
        quickBooksCustomerId: customerId,
        userId: key.slice('user:'.length),
        email: (row.customer_email as string | null) ?? null,
      });
    }
    if (mappings.size >= limit) break;
  }
  return [...mappings.values()];
}

/** The payment date QuickBooks recorded for an invoice, when readable. */
export async function quickBooksInvoicePaidAt(
  db: Database,
  config: QuickBooksConfig,
  invoice: any,
  request: typeof quickBooksRequest = quickBooksRequest,
): Promise<string | null> {
  const linked = Array.isArray(invoice?.LinkedTxn) ? invoice.LinkedTxn : [];
  for (const txn of linked) {
    if (txn?.TxnType !== 'Payment' || !txn?.TxnId) continue;
    try {
      const result = await request<any>(
        db,
        config,
        `payment/${encodeURIComponent(String(txn.TxnId))}`,
      );
      const txnDate = result?.Payment?.TxnDate;
      if (typeof txnDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(txnDate)) {
        // Ledger convention: a provider payment date is stored at
        // midnight US Eastern (05:00Z), matching the existing rows.
        return `${txnDate}T05:00:00.000Z`;
      }
    } catch {
      // Fall through to the invoice's own timestamps.
    }
  }
  const updated = invoice?.MetaData?.LastUpdatedTime;
  return typeof updated === 'string' && updated ? updated : null;
}

export async function syncQuickBooksCustomerLedger(
  db: Database,
  config: QuickBooksConfig,
  mapping: CustomerMapping,
  options: { now?: Date; request?: typeof quickBooksRequest } = {},
): Promise<{ imported: number; updated: number; unchanged: number; failed: number }> {
  const request = options.request ?? quickBooksRequest;
  const now = options.now ?? new Date();
  const counts = { imported: 0, updated: 0, unchanged: 0, failed: 0 };

  const result = await request<any>(
    db,
    config,
    `query?query=${encodeURIComponent(
      `select * from Invoice where CustomerRef = '${escapeQuickBooksQuery(mapping.quickBooksCustomerId)}' maxresults 1000`,
    )}`,
  );
  const invoices: any[] = result?.QueryResponse?.Invoice ?? [];

  // The customer's tuition schedule, when one exists, owns the imported
  // invoices' fulfillment identity (same linkage the platform's own
  // issuance writes).
  const { data: schedule } = await db
    .from('billing_schedules')
    .select('id, fulfillment_type, fulfillment_payload')
    .eq('customer_external_key', `user:${mapping.userId}`)
    .eq('fulfillment_type', 'tuition_payment')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  for (const invoice of invoices) {
    try {
      const providerInvoiceId = String(invoice?.Id ?? '');
      if (!providerInvoiceId) { counts.failed += 1; continue; }
      const status = normalizeQuickBooksInvoiceStatus(invoice);
      const totalCents = Math.round(Number(invoice.TotalAmt) * 100);
      if (!Number.isSafeInteger(totalCents) || totalCents < 0) { counts.failed += 1; continue; }

      const { data: existing } = await db
        .from('billing_invoices')
        .select('id, status, total_cents, paid_at, updated_at')
        .eq('provider', 'quickbooks')
        .eq('provider_invoice_id', providerInvoiceId)
        .maybeSingle();

      const paidAt = status === 'paid'
        ? (existing?.paid_at ?? (await quickBooksInvoicePaidAt(db, config, invoice, request)) ?? now.toISOString())
        : null;

      if (!existing) {
        const inserted = await db.from('billing_invoices').insert({
          provider: 'quickbooks',
          provider_invoice_id: providerInvoiceId,
          invoice_number: invoice.DocNumber || null,
          idempotency_key: `qb-sync:${mapping.quickBooksCustomerId}:${providerInvoiceId}`,
          customer_external_key: `user:${mapping.userId}`,
          customer_email: invoice.BillEmail?.Address || mapping.email,
          total_cents: totalCents,
          currency: 'USD',
          status,
          due_at: typeof invoice.DueDate === 'string' ? invoice.DueDate : null,
          paid_at: paidAt,
          payment_url: invoice.InvoiceLink || null,
          provider_payload: invoice,
          fulfillment_type: schedule?.fulfillment_type ?? null,
          fulfillment_payload: schedule
            ? {
                ...(schedule.fulfillment_payload ?? {}),
                amount_cents: totalCents,
                reconciled_from: 'quickbooks',
                reconciled_at: now.toISOString().slice(0, 10),
              }
            : { reconciled_from: 'quickbooks', reconciled_at: now.toISOString().slice(0, 10) },
          billing_schedule_id: schedule?.id ?? null,
        }).select('id').maybeSingle();
        if (inserted.error) throw new Error(inserted.error.message);
        counts.imported += 1;
        continue;
      }

      const changed =
        existing.status !== status ||
        Number(existing.total_cents) !== totalCents ||
        (status === 'paid' && !existing.paid_at);
      if (!changed) { counts.unchanged += 1; continue; }
      const saved = await db
        .from('billing_invoices')
        .update({
          invoice_number: invoice.DocNumber || null,
          status,
          total_cents: totalCents,
          paid_at: paidAt,
          ...(invoice.InvoiceLink ? { payment_url: invoice.InvoiceLink } : {}),
          provider_payload: invoice,
          updated_at: now.toISOString(),
        })
        .eq('id', existing.id)
        .eq('updated_at', existing.updated_at)
        .select('id')
        .maybeSingle();
      if (saved.error) throw new Error(saved.error.message);
      if (saved.data) counts.updated += 1; else counts.unchanged += 1;
    } catch (cause) {
      counts.failed += 1;
      logger.error('[qb-ledger-sync] invoice reconciliation failed', cause, {
        quickBooksCustomerId: mapping.quickBooksCustomerId,
        providerInvoiceId: String(invoice?.Id ?? ''),
      });
    }
  }
  return counts;
}

export async function runQuickBooksLedgerSync(
  db: Database,
  options: {
    now?: Date;
    limit?: number;
    config?: QuickBooksConfig;
    request?: typeof quickBooksRequest;
  } = {},
): Promise<QuickBooksLedgerSyncResult> {
  const config = options.config ?? (await loadQuickBooksConfig(db));
  const mappings = await loadQuickBooksCustomerMappings(db, options.limit ?? 100);
  const totals: QuickBooksLedgerSyncResult = {
    customers: mappings.length,
    imported: 0,
    updated: 0,
    unchanged: 0,
    failed: 0,
  };
  for (const mapping of mappings) {
    try {
      const counts = await syncQuickBooksCustomerLedger(db, config, mapping, {
        now: options.now,
        request: options.request,
      });
      totals.imported += counts.imported;
      totals.updated += counts.updated;
      totals.unchanged += counts.unchanged;
      totals.failed += counts.failed;
    } catch (cause) {
      totals.failed += 1;
      logger.error('[qb-ledger-sync] customer reconciliation failed', cause, {
        quickBooksCustomerId: mapping.quickBooksCustomerId,
      });
    }
  }
  return totals;
}
