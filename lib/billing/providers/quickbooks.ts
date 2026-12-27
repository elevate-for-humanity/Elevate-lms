import { verifyExamCheckout } from '../../testing/verified-exam-checkout';
import 'server-only';
import { InvoiceTermsConflict, reviseUnpaidProgramInvoice } from '../revise-unpaid-program-invoice';
import { resolveQuickBooksInvoiceLink } from '../quickbooks-invoice-link';
import { createHash } from 'node:crypto';

import type {
  BillingCustomerInput,
  BillingInvoiceResult,
  BillingLineInput,
  BillingProviderAdapter,
  ManualInvoiceInput,
} from '../contracts';
import { assertProviderCanCreateCharges, loadBillingProviderConfig } from '../config';
import {
  escapeQuickBooksQuery,
  loadQuickBooksConfig,
  quickBooksRequest,
} from '@/lib/integrations/quickbooks-client';

type Database = any;

function matchesProgramInvoiceTotal(invoice: { TotalAmt?: unknown }, expectedCents: number): boolean {
  return typeof invoice.TotalAmt === 'number' && Number.isFinite(invoice.TotalAmt) &&
    Number.isSafeInteger(Math.round(invoice.TotalAmt * 100)) &&
    Math.round(invoice.TotalAmt * 100) === expectedCents;
}

function programInvoiceConflict() {
  return new InvoiceTermsConflict('The QuickBooks invoice amount or identity could not be verified. Contact admissions before paying.');
}

export interface ExternalPaymentInput {
  idempotencyKey: string;
  billingScheduleId: string;
  collectionProvider: 'paypal';
  providerPaymentId: string;
  paidAt: string;
}

export interface InvoiceExternalPaymentInput {
  billingInvoiceId: string;
  collectionProvider: 'affirm';
  providerPaymentId: string;
  paidAt: string;
}

export interface QuickBooksInvoiceCollectionState {
  billingInvoiceId: string;
  providerInvoiceId: string;
  amountCents: number;
  invoice: Record<string, any>;
}

async function ensureCustomer(db: Database, input: BillingCustomerInput) {
  const config = await loadQuickBooksConfig(db);
  const query = encodeURIComponent(
    `select * from Customer where PrimaryEmailAddr = '${escapeQuickBooksQuery(input.email)}' maxresults 1`,
  );
  const found = await quickBooksRequest<any>(db, config, `query?query=${query}`);
  if (found.QueryResponse?.Customer?.[0]) return found.QueryResponse.Customer[0];
  try {
    const created = await quickBooksRequest<any>(db, config, 'customer', {
      method: 'POST',
      body: JSON.stringify({
        DisplayName: input.displayName,
        PrimaryEmailAddr: { Address: input.email },
        Notes: `Elevate customer key: ${input.externalKey}`,
      }),
    });
    return created.Customer;
  } catch (cause) {
    // QuickBooks rejects the create when a customer with the same
    // DisplayName already exists under a different (or no) email —
    // fault 6240 "Duplicate Name Exists". That customer is the one this
    // invoice belongs to: look it up by name and reuse it instead of
    // failing the issuance (the failure mode behind the Sep–Nov 2026
    // program-enrollment invoices that never reached their students).
    const faultCode = (cause as { faultCode?: string } | null)?.faultCode;
    const message = cause instanceof Error ? cause.message : String(cause);
    if (faultCode !== '6240' && !/duplicate name/i.test(message)) throw cause;
    const byNameQuery = encodeURIComponent(
      `select * from Customer where DisplayName = '${escapeQuickBooksQuery(input.displayName)}' maxresults 1`,
    );
    const byName = await quickBooksRequest<any>(db, config, `query?query=${byNameQuery}`);
    const existing = byName.QueryResponse?.Customer?.[0];
    if (!existing) throw cause;
    return existing;
  }
}

/** Idempotently prepare a customer for an existing billing schedule. No invoice or charge is created. */
export async function ensureQuickBooksCustomer(
  db: Database,
  input: BillingCustomerInput,
): Promise<string> {
  assertProviderCanCreateCharges('quickbooks', await loadBillingProviderConfig(db));
  const customer = await ensureCustomer(db, input);
  if (!customer?.Id) throw new Error('QuickBooks did not return a customer ID.');
  return String(customer.Id);
}

export async function getQuickBooksInvoiceCollectionState(
  db: Database,
  billingInvoiceId: string,
): Promise<QuickBooksInvoiceCollectionState> {
  const tracked = await db
    .from('billing_invoices')
    .select('id,provider,provider_invoice_id,total_cents,status')
    .eq('id', billingInvoiceId)
    .maybeSingle();
  if (tracked.error || !tracked.data?.provider_invoice_id) {
    throw new Error(tracked.error?.message || 'The QuickBooks invoice is not linked.');
  }
  if (tracked.data.provider !== 'quickbooks') throw new Error('Unsupported invoice provider.');
  if (!['open', 'past_due'].includes(String(tracked.data.status))) {
    throw new Error('This invoice is not open for payment.');
  }

  const config = await loadQuickBooksConfig(db);
  const result = await quickBooksRequest<any>(
    db,
    config,
    `invoice/${encodeURIComponent(String(tracked.data.provider_invoice_id))}`,
  );
  const invoice = result.Invoice;
  if (!invoice?.CustomerRef?.value) throw new Error('QuickBooks invoice customer is unavailable.');
  const amountCents = Math.round(Number(invoice.Balance ?? invoice.TotalAmt ?? 0) * 100);
  if (amountCents <= 0) throw new Error('This invoice no longer has an outstanding balance.');
  if (amountCents !== Number(tracked.data.total_cents)) {
    throw new Error('The QuickBooks balance changed. Refresh the dashboard before paying.');
  }
  return {
    billingInvoiceId: tracked.data.id,
    providerInvoiceId: String(tracked.data.provider_invoice_id),
    amountCents,
    invoice,
  };
}

export async function recordQuickBooksInvoiceExternalPayment(
  db: Database,
  input: InvoiceExternalPaymentInput,
): Promise<{ providerPaymentId: string; quickBooksPaymentId?: string }> {
  const existing = await db
    .from('billing_invoices')
    .select('id,provider_payment_id,provider_payment_status,status,provider_payload')
    .eq('id', input.billingInvoiceId)
    .maybeSingle();
  if (existing.error || !existing.data) {
    throw new Error(existing.error?.message || 'The tracked invoice was not found.');
  }
  if (
    existing.data.provider_payment_id === input.providerPaymentId &&
    existing.data.provider_payment_status === 'recorded'
  ) {
    return {
      providerPaymentId: input.providerPaymentId,
      quickBooksPaymentId: existing.data.provider_payload?.externalPayment?.Id,
    };
  }

  const state = await getQuickBooksInvoiceCollectionState(db, input.billingInvoiceId);
  const config = await loadQuickBooksConfig(db);
  const paymentResult = await quickBooksRequest<any>(db, config, `payment?requestid=${createHash('sha256').update(`${input.collectionProvider}-payment:${input.providerPaymentId}`).digest('hex').slice(0, 50)}`, {
    method: 'POST',
    body: JSON.stringify({
      CustomerRef: { value: state.invoice.CustomerRef.value },
      TotalAmt: state.amountCents / 100,
      TxnDate: input.paidAt.slice(0, 10),
      PaymentRefNum: `Affirm ${input.providerPaymentId}`.slice(0, 21),
      PrivateNote: `Affirm invoice payment ${input.providerPaymentId}`,
      Line: [
        {
          Amount: state.amountCents / 100,
          LinkedTxn: [{ TxnId: state.providerInvoiceId, TxnType: 'Invoice' }],
        },
      ],
    }),
  });
  if (!paymentResult.Payment?.Id) throw new Error('QuickBooks did not confirm a payment record.');
  const updatedPayload = { ...state.invoice, externalPayment: paymentResult.Payment };
  const saved = await db
    .from('billing_invoices')
    .update({
      collection_provider: input.collectionProvider,
      provider_payment_id: input.providerPaymentId,
      provider_payment_status: 'recorded',
      status: 'paid',
      paid_at: input.paidAt,
      provider_payload: updatedPayload,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.billingInvoiceId)
    .in('status', ['open', 'past_due']);
  if (saved.error) {
    throw new Error(
      `Payment was recorded in QuickBooks but the local ledger update failed: ${saved.error.message}`,
    );
  }
  return {
    providerPaymentId: input.providerPaymentId,
    quickBooksPaymentId: paymentResult.Payment?.Id,
  };
}

async function ensureItem(db: Database, line: BillingLineInput) {
  const config = await loadQuickBooksConfig(db);
  const name = `Elevate | ${line.canonicalKey}`.slice(0, 100);
  const query = encodeURIComponent(
    `select * from Item where Name = '${escapeQuickBooksQuery(name)}' maxresults 1`,
  );
  const found = await quickBooksRequest<any>(db, config, `query?query=${query}`);
  if (found.QueryResponse?.Item?.[0]) return found.QueryResponse.Item[0];
  const incomeQuery = encodeURIComponent(
    "select * from Account where AccountType = 'Income' maxresults 1",
  );
  const income = await quickBooksRequest<any>(db, config, `query?query=${incomeQuery}`);
  const incomeAccountId = income.QueryResponse?.Account?.[0]?.Id;
  if (!incomeAccountId)
    throw new Error('QuickBooks needs an income account before catalog items can be created.');
  const created = await quickBooksRequest<any>(db, config, 'item', {
    method: 'POST',
    body: JSON.stringify({
      Name: name,
      Type: 'Service',
      Description: line.description || line.name,
      UnitPrice: line.unitAmountCents / 100,
      IncomeAccountRef: { value: incomeAccountId },
    }),
  });
  return created.Item;
}

// A retry of the same checkout must reuse its invoice. A new checkout after
// cancellation must never reuse the canceled term's already-paid receipt.
async function resolvePaidCheckoutRetry(db: Database, input: ManualInvoiceInput, existingId: string) {
  if (input.billingScheduleId || input.idempotencyKey.includes(':restart:')) return null;
  let product: string;
  switch (input.fulfillment?.type) {
    case 'platform_subscription': product = 'platform-subscription'; break;
    case 'host_shop_subscription': product = 'host-shop-subscription'; break;
    case 'course_builder_subscription': product = 'individual-app-course-builder'; break;
    case 'individual_app_subscription': product = 'individual-app-' + input.fulfillment.payload.app_slug; break;
    default: return null;
  }
  const { data: schedule, error } = await db.from('billing_schedules')
    .select('id,status,store_checkout_invoice_id,updated_at')
    .eq('provider', 'quickbooks').eq('customer_external_key', input.customer.externalKey)
    .eq('canonical_product_key', product).maybeSingle();
  if (error) throw new Error('Could not verify the current subscription schedule.');
  if (schedule?.status === 'canceled') {
    const generation = schedule.store_checkout_invoice_id || `${schedule.id}:${schedule.updated_at}`;
    return `${input.idempotencyKey}:restart:${generation}`;
  }
  if (!schedule?.store_checkout_invoice_id || schedule.store_checkout_invoice_id === existingId) return null;
  const { data: last, error: lastError } = await db.from('billing_invoices').select('idempotency_key')
    .eq('id', schedule.store_checkout_invoice_id).eq('customer_external_key', input.customer.externalKey).maybeSingle();
  if (lastError || !last) throw new Error('Could not verify the subscription checkout receipt.');
  return last.idempotency_key?.startsWith(input.idempotencyKey + ':restart:') ? last.idempotency_key : null;
}

export function createQuickBooksBillingProvider(db: Database): BillingProviderAdapter {
  return {
    provider: 'quickbooks',
    async createManualInvoice(input: ManualInvoiceInput): Promise<BillingInvoiceResult> {
      if (input.fulfillment?.type === 'testing_booking') {
        const payload = input.fulfillment.payload;
        const verified = await verifyExamCheckout(db, payload.selection_ids, String(payload.payer_id || ''));
        if (verified.total_cents !== input.lines.reduce((sum, line) => sum + line.quantity * line.unitAmountCents, 0)
          || verified.provider !== payload.exam_type || verified.exam_name !== payload.exam_name) {
          throw new Error('Testing invoice does not match the verified exam selection.');
        }
      }
      assertProviderCanCreateCharges('quickbooks', await loadBillingProviderConfig(db));
      const totalCents = input.lines.reduce((sum, line) => sum + line.quantity * line.unitAmountCents, 0);
      const existing = await db
        .from('billing_invoices')
        .select('id,provider_invoice_id,invoice_number,payment_url,total_cents,status,customer_external_key,customer_email,fulfillment_type,fulfillment_payload,provider_payload')
        .eq('idempotency_key', input.idempotencyKey)
        .maybeSingle();
      if (existing.error)
        throw new Error(`Could not check invoice idempotency: ${existing.error.message}`);
      if (existing.data?.provider_invoice_id) {
        if (existing.data.status === 'paid' && existing.data.customer_external_key === input.customer.externalKey) {
          const retryKey = await resolvePaidCheckoutRetry(db, input, existing.data.id);
          if (retryKey) return createQuickBooksBillingProvider(db).createManualInvoice({ ...input, idempotencyKey: retryKey });
        }
        const changedTerms = Number(existing.data.total_cents) !== totalCents ||
          ['total_tuition_cents', 'required_amount_cents', 'coupon_code', 'payment_plan', 'full_application_required'].some(
            key => existing.data.fulfillment_payload?.[key] !== input.fulfillment?.payload?.[key],
          );
        if (changedTerms && input.allowUnpaidProgramRevision)
          return reviseUnpaidProgramInvoice(db, existing.data, input, totalCents);
        let paymentUrl = existing.data.payment_url || undefined;
        if (input.fulfillment?.type === 'program_enrollment') {
          if (changedTerms || existing.data.fulfillment_type !== 'program_enrollment' ||
              existing.data.customer_external_key !== input.customer.externalKey ||
              existing.data.customer_email?.toLowerCase() !== input.customer.email.toLowerCase() ||
              !['enrollment_id', 'student_id', 'program_id'].every(key =>
                typeof input.fulfillment?.payload[key] === 'string' &&
                existing.data.fulfillment_payload?.[key] === input.fulfillment.payload[key]))
            throw programInvoiceConflict();
          const config = await loadQuickBooksConfig(db);
          const result = await quickBooksRequest<any>(db, config,
            `invoice/${encodeURIComponent(existing.data.provider_invoice_id)}?include=invoiceLink`);
          if (!result.Invoice || String(result.Invoice.Id) !== String(existing.data.provider_invoice_id) ||
              !matchesProgramInvoiceTotal(result.Invoice, totalCents))
            throw programInvoiceConflict();
          paymentUrl = result.Invoice.InvoiceLink || paymentUrl;
        }
        if (!paymentUrl && ['open', 'past_due'].includes(existing.data.status)) {
          const config = await loadQuickBooksConfig(db);
          paymentUrl = await resolveQuickBooksInvoiceLink(
            { Id: existing.data.provider_invoice_id },
            (path) => quickBooksRequest(db, config, path),
          );
          if (paymentUrl) {
            const saved = await db
              .from('billing_invoices')
              .update({ payment_url: paymentUrl, updated_at: new Date().toISOString() })
              .eq('idempotency_key', input.idempotencyKey);
            if (saved.error) throw new Error('Could not save the QuickBooks payment link.');
          }
        }
        return {
          provider: 'quickbooks',
          providerInvoiceId: existing.data.provider_invoice_id,
          invoiceNumber: existing.data.invoice_number || undefined,
          paymentUrl,
          totalCents: existing.data.total_cents,
        };
      }

      if (existing.data && existing.data.status !== 'failed')
        throw new Error('An invoice with this idempotency key is already being created.');
      const reservation = existing.data
        ? await db
            .from('billing_invoices')
            .update({
              status: 'draft',
              billing_schedule_id: input.billingScheduleId || null,
              customer_external_key: input.customer.externalKey,
              customer_email: input.customer.email,
              total_cents: totalCents,
              due_at: input.dueDate,
              fulfillment_type: input.fulfillment?.type || null,
              fulfillment_payload: input.fulfillment?.payload || {},
              updated_at: new Date().toISOString(),
            })
            .eq('idempotency_key', input.idempotencyKey)
            .eq('status', 'failed')
            .select('id')
            .maybeSingle()
        : await db
            .from('billing_invoices')
            .insert({
              provider: 'quickbooks',
              provider_invoice_id: null,
              idempotency_key: input.idempotencyKey,
              billing_schedule_id: input.billingScheduleId || null,
              customer_external_key: input.customer.externalKey,
              customer_email: input.customer.email,
              total_cents: totalCents,
              currency: 'USD',
              status: 'draft',
              due_at: input.dueDate,
              fulfillment_type: input.fulfillment?.type || null,
              fulfillment_payload: input.fulfillment?.payload || {},
            })
            .select('id')
            .single();
      if (reservation.error) {
        if (reservation.error.code === '23505')
          throw new Error('An invoice with this idempotency key is already being created.');
        throw new Error(`Could not reserve invoice: ${reservation.error.message}`);
      }
      if (!reservation.data) throw new Error('This invoice retry is already being processed.');

      try {
        if (input.fulfillment?.type === 'testing_booking') {
          await verifyExamCheckout(db, input.fulfillment.payload.selection_ids, String(input.fulfillment.payload.payer_id || ''));
        }
        const config = await loadQuickBooksConfig(db);
        const customer = await ensureCustomer(db, input.customer);
        const lineItems = await Promise.all(
          input.lines.map(async (line) => ({ line, item: await ensureItem(db, line) })),
        );
        const result = await quickBooksRequest<any>(db, config, `invoice?requestid=${createHash('sha256').update(input.idempotencyKey).digest('hex').slice(0, 50)}`, {
          method: 'POST',
          body: JSON.stringify({
            CustomerRef: { value: customer.Id },
            DueDate: input.dueDate,
            BillEmail: { Address: input.customer.email },
            PrivateNote: `${input.memo || 'Elevate invoice'} | key=${input.idempotencyKey}`,
            AllowOnlineCreditCardPayment: true,
            AllowOnlineACHPayment: true,
            Line: lineItems.map(({ line, item }) => ({
              Amount: (line.quantity * line.unitAmountCents) / 100,
              DetailType: 'SalesItemLineDetail',
              Description: line.description || line.name,
              SalesItemLineDetail: {
                ItemRef: { value: item.Id, name: item.Name },
                Qty: line.quantity,
                UnitPrice: line.unitAmountCents / 100,
              },
            })),
          }),
        });
        const invoice = result.Invoice;
        if (!invoice?.Id) throw new Error('QuickBooks did not return an invoice ID.');
        const mismatchedProgramTotal = input.fulfillment?.type === 'program_enrollment' &&
          !matchesProgramInvoiceTotal(invoice, totalCents);
        // Preserve the provider ID for reconciliation even when the invoice is
        // not payable through this checkout. Never expose a mismatched link.
        let paymentUrl = mismatchedProgramTotal ? undefined : invoice.InvoiceLink || undefined;
        const inserted = await db
          .from('billing_invoices')
          .update({
            provider_invoice_id: invoice.Id,
            invoice_number: invoice.DocNumber || null,
            status: 'open',
            payment_url: paymentUrl ?? null,
            provider_payload: invoice,
            updated_at: new Date().toISOString(),
          })
          .eq('idempotency_key', input.idempotencyKey)
          .eq('status', 'draft');
        if (inserted.error)
          throw new Error(
            `Invoice created in QuickBooks but local tracking failed: ${inserted.error.message}`,
          );
        if (mismatchedProgramTotal) throw programInvoiceConflict();
        // Save the created invoice ID before reading its link so a retry cannot create another invoice.
        if (!paymentUrl) {
          paymentUrl = await resolveQuickBooksInvoiceLink(invoice, (path) =>
            quickBooksRequest(db, config, path),
          );
          if (paymentUrl) {
            const saved = await db
              .from('billing_invoices')
              .update({ payment_url: paymentUrl, updated_at: new Date().toISOString() })
              .eq('idempotency_key', input.idempotencyKey);
            if (saved.error) throw new Error('Could not save the QuickBooks payment link.');
          }
        }
        return {
          provider: 'quickbooks',
          providerInvoiceId: invoice.Id,
          invoiceNumber: invoice.DocNumber || undefined,
          paymentUrl: paymentUrl || undefined,
          totalCents,
        };
      } catch (cause) {
        await db
          .from('billing_invoices')
          .update({
            status: 'failed',
            provider_payload: { error: cause instanceof Error ? cause.message : String(cause) },
            updated_at: new Date().toISOString(),
          })
          .eq('idempotency_key', input.idempotencyKey)
          .eq('status', 'draft');
        throw cause;
      }
    },
  };
}

/**
 * Record a provider-confirmed payment against its matching QuickBooks invoice.
 * The provider payment ID and the QuickBooks Request-Id make webhook retries
 * idempotent. Raw payment credentials never enter this service or database.
 */
export async function recordQuickBooksExternalPayment(
  db: Database,
  input: ExternalPaymentInput & {
    /**
     * Apply the payment to this local invoice row instead of looking it up by
     * idempotency key. Used by reconcile when a PayPal payment belongs to an
     * already-created invoice for the same schedule + amount + week (usually
     * the fallback invoice): the payment is recorded against that invoice
     * rather than creating a second invoice for the same week.
     */
    billingInvoiceId?: string;
  },
): Promise<{ providerPaymentId: string; quickBooksPaymentId?: string }> {
  const existing = input.billingInvoiceId
    ? await db
        .from('billing_invoices')
        .select(
          'id,provider_invoice_id,provider_payload,provider_payment_id,provider_payment_status,status',
        )
        .eq('id', input.billingInvoiceId)
        .maybeSingle()
    : await db
        .from('billing_invoices')
        .select(
          'id,provider_invoice_id,provider_payload,provider_payment_id,provider_payment_status,status',
        )
        .eq('idempotency_key', input.idempotencyKey)
        .maybeSingle();
  if (existing.error || !existing.data?.provider_invoice_id) {
    throw new Error(
      existing.error?.message ||
        'QuickBooks invoice must exist before its payment can be recorded.',
    );
  }
  if (
    existing.data.provider_payment_id === input.providerPaymentId &&
    existing.data.provider_payment_status === 'recorded'
  ) {
    return {
      providerPaymentId: input.providerPaymentId,
      quickBooksPaymentId: existing.data.provider_payload?.externalPayment?.Id,
    };
  }

  const invoice = existing.data.provider_payload;
  const customerId = invoice?.CustomerRef?.value;
  if (!customerId) throw new Error('QuickBooks invoice is missing its customer reference.');

  const config = await loadQuickBooksConfig(db);
  const paymentResult = await quickBooksRequest<any>(db, config, `payment?requestid=${createHash('sha256').update(`paypal-payment:${input.providerPaymentId}`).digest('hex').slice(0, 50)}`, {
    method: 'POST',
    body: JSON.stringify({
      CustomerRef: { value: customerId },
      TotalAmt: Number(existing.data.provider_payload?.TotalAmt || 0),
      TxnDate: input.paidAt.slice(0, 10),
      PaymentRefNum: `PayPal ${input.providerPaymentId}`.slice(0, 21),
      PrivateNote: `PayPal automatic tuition payment ${input.providerPaymentId}`,
      Line: [
        {
          Amount: Number(existing.data.provider_payload?.TotalAmt || 0),
          LinkedTxn: [{ TxnId: existing.data.provider_invoice_id, TxnType: 'Invoice' }],
        },
      ],
    }),
  });
  if (!paymentResult.Payment?.Id) throw new Error('QuickBooks did not confirm a payment record.');
  const updatedPayload = { ...invoice, externalPayment: paymentResult.Payment };
  const saved = await db
    .from('billing_invoices')
    .update({
      billing_schedule_id: input.billingScheduleId,
      collection_provider: input.collectionProvider,
      provider_payment_id: input.providerPaymentId,
      provider_payment_status: 'recorded',
      status: 'paid',
      paid_at: input.paidAt,
      provider_payload: updatedPayload,
      updated_at: new Date().toISOString(),
    })
    .eq('id', existing.data.id);
  if (saved.error) {
    throw new Error(
      `Payment was recorded in QuickBooks but the local ledger update failed: ${saved.error.message}`,
    );
  }
  return {
    providerPaymentId: input.providerPaymentId,
    quickBooksPaymentId: paymentResult.Payment?.Id,
  };
}
