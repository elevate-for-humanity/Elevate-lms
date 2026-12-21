import 'server-only';
import { logger } from '@/lib/logger';
import { loadQuickBooksConfig, quickBooksRequest } from '@/lib/integrations/quickbooks-client';
import { normalizeQuickBooksInvoiceStatus, quickBooksRevisionMatches } from './quickbooks-webhook';

/** Recover a delayed callback through the authenticated provider API, never a browser paid flag. */
export async function refreshOwnedProgramPayment(db: any, row: any, userId: string) {
  if (row.customer_external_key !== `user:${userId}` || row.fulfillment_payload?.student_id !== userId)
    throw new Error('The payment request does not belong to this learner.');
  if (row.status === 'paid') return;
  if (row.provider !== 'quickbooks' || !row.provider_invoice_id || !['open', 'past_due'].includes(row.status)) return;
  const config = await loadQuickBooksConfig(db);
  const result = await quickBooksRequest<any>(db, config,
    `invoice/${encodeURIComponent(row.provider_invoice_id)}`);
  const invoice = result.Invoice;
  const originalCustomer = row.provider_payload?.CustomerRef?.value;
  if (!originalCustomer || String(invoice?.Id) !== String(row.provider_invoice_id) ||
      String(invoice?.CustomerRef?.value) !== String(originalCustomer) ||
      Math.round(Number(invoice?.TotalAmt) * 100) !== Number(row.total_cents) ||
      !quickBooksRevisionMatches(invoice, row.fulfillment_payload) ||
      !(Number(row.total_cents) > 0)) throw new Error('The provider invoice does not match the checkout.');
  if (normalizeQuickBooksInvoiceStatus(invoice) !== 'paid') return;
  const paidAt = new Date().toISOString();
  const mutation = db.from('billing_invoices').update({ status: 'paid', paid_at: paidAt,
    provider_payload: invoice, updated_at: paidAt }).eq('id', row.id)
    .eq('provider', 'quickbooks').eq('provider_invoice_id', row.provider_invoice_id)
    .eq('fulfillment_type', 'program_enrollment')
    .eq('customer_external_key', `user:${userId}`).eq('total_cents', row.total_cents).in('status', ['open', 'past_due'])
    .eq('updated_at', row.updated_at);
  const saved = await mutation.select('id').maybeSingle();
  if (saved.error || !saved.data) throw new Error('Confirmed payment could not be saved. Refresh payment verification.');
  // The same durable fulfillment contract is used by the signed webhook.
  const queued = await db.from('billing_fulfillment_jobs').upsert({
    billing_invoice_id: row.id, fulfillment_type: row.fulfillment_type,
    payload: row.fulfillment_payload, status: 'pending', updated_at: paidAt,
  }, { onConflict: 'billing_invoice_id', ignoreDuplicates: true });
  if (queued.error) throw new Error('Confirmed payment fulfillment could not be queued.');
  // Advance the enrollment now, in this request: the fulfillment outbox
  // used to wait for a cron call that might never come, leaving a learner
  // whose payment just verified stuck at a checkout state. Best effort —
  // a processing failure leaves the job pending for the cron sweeper and
  // must not hide the confirmed payment from the learner.
  try {
    const { processBillingFulfillmentJobs } = await import('./handlers/process-billing-fulfillment');
    const result = await processBillingFulfillmentJobs(db, 1, [row.id]);
    if (result.error || result.failed) logger.warn('[payment-refresh] delivery requires reconciliation', { ...result });
  } catch (cause) {
    logger.error('[payment-refresh] inline fulfillment failed', cause, { invoiceId: row.id });
  }
}

