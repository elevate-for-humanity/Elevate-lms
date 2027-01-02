import { NextRequest, NextResponse } from 'next/server';
import {
  getQuickBooksWebhookVerifier,
  quickBooksWebhookChanges,
  invoicesLinkedToPayment,
  normalizeQuickBooksInvoiceStatus,
  verifyQuickBooksWebhook,
  quickBooksRevisionMatches,
} from '@/lib/billing/quickbooks-webhook';
import { loadQuickBooksConfig, QuickBooksError, quickBooksRequest } from '@/lib/integrations/quickbooks-client';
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
  const db = await requireAdminClient();
  const config = await loadQuickBooksConfig(db);
  const { invoices: invoiceIds, payments } = quickBooksWebhookChanges(payload, config.realmId);
  const queuedIds = new Set<string>();
  let needsRetry = false;
  const attemptedInvoices = new Set<string>();

  // Billing access hold auto-release (lib/billing/access-hold.ts): when a
  // QuickBooks payment lands, a held student whose past-due balance is
  // gone gets their dashboard and clock-in back automatically — no admin
  // action. Best-effort only: a release failure never fails the webhook,
  // and the payment-monitoring sweep retries it.
  async function maybeReleaseHold(userId: string | null, quickBooksCustomerId: string | null) {
    if (!userId || !quickBooksCustomerId) return;
    try {
      const { releaseBillingHoldIfSettled } = await import('@/lib/billing/access-hold');
      const result = await quickBooksRequest<any>(
        db,
        config,
        `query?query=${encodeURIComponent(
          `select * from Invoice where CustomerRef = '${quickBooksCustomerId}' and Balance > '0'`,
        )}`,
      );
      const today = new Date().toISOString().slice(0, 10);
      const openPastDueCents = ((result?.QueryResponse?.Invoice ?? []) as any[])
        .filter((inv) => typeof inv?.DueDate === 'string' && inv.DueDate < today)
        .reduce((sum, inv) => sum + Math.round(Number(inv?.Balance ?? 0) * 100), 0);
      const released = await releaseBillingHoldIfSettled(db, userId, {
        quickBooksOpenPastDueCents: openPastDueCents,
      });
      if (released) logger.info('[quickbooks-webhook] billing access hold released', { userId });
    } catch (cause) {
      logger.warn('[quickbooks-webhook] billing hold release check failed', { userId, cause });
    }
  }

  async function synchronizeInvoice(invoiceId: string) {
    if (attemptedInvoices.has(invoiceId)) return;
    attemptedInvoices.add(invoiceId);
    try {
      const tracked = await db.from('billing_invoices').select('total_cents,paid_at,updated_at,provider_payload,fulfillment_payload,customer_external_key')
        .eq('provider', 'quickbooks').eq('provider_invoice_id', invoiceId).maybeSingle();
      if (tracked.error) throw new Error(tracked.error.message);
      if (!tracked.data) {
        // Untracked invoice (issued outside the platform ledger): a paid
        // event can still belong to a held student — resolve the customer
        // through tracked history and run the same release check.
        const result = await quickBooksRequest<any>(
          db,
          config,
          `invoice/${encodeURIComponent(invoiceId)}?include=invoiceLink`,
        );
        const invoice = result.Invoice;
        if (invoice?.Id === invoiceId && normalizeQuickBooksInvoiceStatus(invoice) === 'paid' && invoice.CustomerRef?.value) {
          const { findUserIdForQuickBooksCustomer } = await import('@/lib/billing/access-hold');
          const userId = await findUserIdForQuickBooksCustomer(db, String(invoice.CustomerRef.value));
          await maybeReleaseHold(userId, String(invoice.CustomerRef.value));
        }
        return;
      }
      const result = await quickBooksRequest<any>(
        db,
        config,
        `invoice/${encodeURIComponent(invoiceId)}?include=invoiceLink`,
      );
      const invoice = result.Invoice;
      if (invoice?.Id !== invoiceId) throw new Error('Invoice readback mismatch');
      const status = normalizeQuickBooksInvoiceStatus(invoice);
      const totalCents = typeof invoice.TotalAmt === 'number' ? Math.round(invoice.TotalAmt * 100) : NaN;
      if (!Number.isSafeInteger(totalCents) || totalCents < 0)
        throw new Error('Verified invoice total is required.');
      // A checkout revision updates the provider before the local ledger. Do
      // not deliver the old full-tuition payload for a newly paid deposit.
      // Retry this webhook after the revision reconciles the same invoice.
      if ((status !== 'void' && Number(tracked.data.total_cents) !== totalCents) ||
          !quickBooksRevisionMatches(invoice, tracked.data.fulfillment_payload) ||
          !invoice.CustomerRef?.value ||
          tracked.data.provider_payload?.CustomerRef?.value !== invoice.CustomerRef.value)
        throw new Error('Invoice terms are awaiting reconciliation.');
      const observedAt = new Date().toISOString();
      const mutation = db
        .from('billing_invoices')
        .update({
          invoice_number: invoice.DocNumber || null,
          status,
          paid_at: status === 'paid' ? (tracked.data.paid_at ?? observedAt) : null,
          ...(invoice.InvoiceLink ? { payment_url: invoice.InvoiceLink } : {}),
          provider_payload: invoice,
          updated_at: observedAt,
        })
        .eq('provider', 'quickbooks')
        .eq('provider_invoice_id', invoiceId)
        .eq('total_cents', status === 'void' ? Number(tracked.data.total_cents) : totalCents)
        .eq('updated_at', tracked.data.updated_at);
      // Concurrent deliveries must preserve the first recorded payment time. A
      // retry re-reads the current ledger before enqueuing the same invoice.
      const guarded = tracked.data.paid_at === null
        ? mutation.is('paid_at', null)
        : mutation.eq('paid_at', tracked.data.paid_at);
      const update = await guarded.select('id,fulfillment_type,fulfillment_payload')
        .maybeSingle();
      if (update.error) throw new Error(update.error.message);
      if (!update.data) throw new Error('Invoice changed during webhook synchronization.');
      if (status === 'paid') {
        const key = tracked.data.customer_external_key as string | null;
        const userId = key && key.startsWith('user:') ? key.slice('user:'.length) : null;
        await maybeReleaseHold(userId, String(invoice.CustomerRef.value));
      }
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
        queuedIds.add(update.data.id);
      }
    } catch (cause) {
      needsRetry = true;
      logger.error('[quickbooks-webhook] invoice synchronization failed', cause, { invoiceId });
    }
  }
  // Apply independent verified events even if another entity requires redelivery.
  for (const invoiceId of invoiceIds) await synchronizeInvoice(invoiceId);
  for (const paymentId of payments) {
    try {
      const result = await quickBooksRequest<{ Payment?: { Id?: string } }>(
        db, config, `payment/${encodeURIComponent(paymentId)}`,
      );
      if (result.Payment?.Id !== paymentId) throw new Error('Payment readback mismatch');
      for (const id of invoicesLinkedToPayment(result.Payment)) await synchronizeInvoice(id);
    } catch (cause) {
      if (cause instanceof QuickBooksError && cause.httpStatus === 400 && cause.faultCode === '610') {
        logger.warn('[quickbooks-webhook] referenced payment no longer exists', { paymentId });
        continue;
      }
      needsRetry = true;
      logger.error('[quickbooks-webhook] payment lookup failed', cause, { paymentId });
    }
  }
  if (queuedIds.size) {
    // Advance the paid enrollment now, in this request: the fulfillment
    // outbox used to wait for a cron call that might never come, leaving
    // paid students stuck at checkout states. A processing failure leaves
    // the job pending/failed for the cron sweeper and must not fail the
    // webhook — QuickBooks has already been told the truth (invoice paid).
    try {
      const { processBillingFulfillmentJobs } = await import(
        '@/lib/billing/handlers/process-billing-fulfillment'
      );
      const result = await processBillingFulfillmentJobs(db, 100, [...queuedIds]);
      if (result.error || result.failed) logger.warn('[quickbooks-webhook] delivery requires reconciliation', result);
    } catch (cause) {
      logger.error('[quickbooks-webhook] inline fulfillment processing failed', cause);
    }
  }
  if (needsRetry) return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
  return NextResponse.json({ ok: true, processed: attemptedInvoices.size });
}

