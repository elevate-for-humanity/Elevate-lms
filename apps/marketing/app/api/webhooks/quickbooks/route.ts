import { NextRequest, NextResponse } from 'next/server';
import {
  getQuickBooksWebhookVerifier,
  invoiceIdsFromWebhook,
  normalizeQuickBooksInvoiceStatus,
  verifyQuickBooksWebhook,
  quickBooksRevisionMatches,
} from '@/lib/billing/quickbooks-webhook';
import { loadQuickBooksConfig, quickBooksRequest } from '@/lib/integrations/quickbooks-client';
import { logger } from '@/lib/logger';
import { requireAdminClient } from '@/lib/supabase/admin';
import { hydrateProcessEnv } from '@/lib/secrets';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  await hydrateProcessEnv();
  const verifier = getQuickBooksWebhookVerifier();
  if (!verifier) {
    return NextResponse.json({ error: 'Webhook temporarily unavailable' }, { status: 503 });
  }
  const rawBody = await request.text();
  if (!verifyQuickBooksWebhook(rawBody, request.headers.get('intuit-signature'), verifier)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }
  const invoiceIds = invoiceIdsFromWebhook(payload);
  const db = await requireAdminClient();
  const config = await loadQuickBooksConfig(db);
  let queuedPaidJob = false;

  for (const invoiceId of invoiceIds) {
    try {
      const result = await quickBooksRequest<any>(
        db,
        config,
        `invoice/${encodeURIComponent(invoiceId)}?include=invoiceLink`,
      );
      const invoice = result.Invoice;
      const status = normalizeQuickBooksInvoiceStatus(invoice);
      const totalCents = Math.round(Number(invoice.TotalAmt) * 100);
      if (!Number.isSafeInteger(totalCents) || totalCents < 0)
        throw new Error('Verified invoice total is required.');
      // A checkout revision updates the provider before the local ledger. Do
      // not deliver the old full-tuition payload for a newly paid deposit.
      // Retry this webhook after the revision reconciles the same invoice.
      const tracked = await db.from('billing_invoices').select('total_cents,provider_payload,fulfillment_payload')
        .eq('provider', 'quickbooks').eq('provider_invoice_id', invoiceId).maybeSingle();
      if (tracked.error) throw new Error(tracked.error.message);
      if (!tracked.data) continue;
      if ((status !== 'void' && Number(tracked.data.total_cents) !== totalCents) ||
          !quickBooksRevisionMatches(invoice, tracked.data.fulfillment_payload) ||
          !invoice.CustomerRef?.value ||
          tracked.data.provider_payload?.CustomerRef?.value !== invoice.CustomerRef.value)
        throw new Error('Invoice terms are awaiting reconciliation.');
      const update = await db
        .from('billing_invoices')
        .update({
          invoice_number: invoice.DocNumber || null,
          status,
          paid_at: status === 'paid' ? new Date().toISOString() : null,
          ...(invoice.InvoiceLink ? { payment_url: invoice.InvoiceLink } : {}),
          provider_payload: invoice,
          updated_at: new Date().toISOString(),
        })
        .eq('provider', 'quickbooks')
        .eq('provider_invoice_id', invoiceId)
        .eq('total_cents', status === 'void' ? Number(tracked.data.total_cents) : totalCents)
        .select('id,fulfillment_type,fulfillment_payload')
        .maybeSingle();
      if (update.error) throw new Error(update.error.message);
      if (!update.data) throw new Error('Invoice changed during webhook synchronization.');
      if (status === 'paid' && update.data?.fulfillment_type) {
        const queued = await db.from('billing_fulfillment_jobs').upsert(
          {
            billing_invoice_id: update.data.id,
            fulfillment_type: update.data.fulfillment_type,
            payload: {
              ...((update.data.fulfillment_payload as Record<string, unknown> | null) ?? {}),
              provider: 'quickbooks',
            },
            status: 'pending',
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'billing_invoice_id', ignoreDuplicates: true },
        );
        if (queued.error) throw new Error(queued.error.message);
        queuedPaidJob = true;
      }
    } catch (cause) {
      logger.error('[quickbooks-webhook] invoice synchronization failed', cause, { invoiceId });
      return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
    }
  }
  if (queuedPaidJob) {
    // Advance the paid enrollment now, in this request: the fulfillment
    // outbox used to wait for a cron call that might never come, leaving
    // paid students stuck at checkout states. A processing failure leaves
    // the job pending/failed for the cron sweeper and must not fail the
    // webhook — QuickBooks has already been told the truth (invoice paid).
    try {
      const { processBillingFulfillmentJobs } = await import(
        '@/lib/billing/handlers/process-billing-fulfillment'
      );
      await processBillingFulfillmentJobs(db);
    } catch (cause) {
      logger.error('[quickbooks-webhook] inline fulfillment processing failed', cause);
    }
  }
  return NextResponse.json({ ok: true, processed: invoiceIds.length });
}

