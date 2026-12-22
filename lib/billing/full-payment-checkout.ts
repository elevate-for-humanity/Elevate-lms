import 'server-only';

import { createPayPalStoreOrder, type PayPalStoreLine } from '@/lib/store/paypal-checkout';

/**
 * One checkout contract for every product family: the buyer pays the full
 * amount in one immediate payment. Deposits, installments, pay-later invoices,
 * and BNPL are rejected before any order or provider session is created.
 */
export class FullPaymentRequiredError extends Error {
  constructor(
    message = 'Checkout requires one full payment. Deposits, installments, invoices, and BNPL are not allowed.',
  ) {
    super(message);
    this.name = 'FullPaymentRequiredError';
  }
}

const DISALLOWED_KEYS = new Set([
  'deposit',
  'depositcents',
  'installment',
  'installments',
  'installmentcount',
  'installmentcents',
  'installment_count',
  'installment_amount_cents',
  'downpayment',
  'down_payment',
  'down_payment_cents',
  'payment_plan_months',
  'weekly_payment',
  'monthly_payment_amount',
  'payment_plan',
  'paymentplan',
  'paymentchoice',
  'payment_choice',
  'bnpl',
  'affirm',
  'sezzle',
  'klarna',
  'afterpay',
  'pay_later',
  'invoice_only',
  'invoice_url',
  'invoice',
  'invoiceid',
  'invoice_id',
  'billinginvoiceid',
  'billing_invoice_id',
  'payment_link',
  'paymentlink',
]);

const ALLOWED_PROVIDERS = new Set(['paypal']);

export function assertFullPaymentOnly(input: unknown): void {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (value === undefined || value === null || value === false || value === '' || value === 0) continue;
    const normalized = key.toLowerCase();
    if (DISALLOWED_KEYS.has(normalized)) {
      if ((normalized === 'paymentchoice' || normalized === 'payment_choice') && String(value).toLowerCase() === 'full') continue;
      if (
        (normalized === 'payment_plan' || normalized === 'paymentplan') &&
        String(value).toLowerCase() === 'full'
      )
        continue;
      throw new FullPaymentRequiredError();
    }
    if (normalized === 'payment_method' || normalized === 'paymentmethod' || normalized === 'payment_provider' || normalized === 'paymentprovider') {
      if (!ALLOWED_PROVIDERS.has(String(value).toLowerCase()))
        throw new FullPaymentRequiredError('QuickBooks invoice checkout is disabled. Pay the full amount with PayPal.');
    }
  }
}

export function fullPaymentTotalCents(
  lines: Array<{ quantity: number; unitAmountCents: number }>,
): number {
  const total = lines.reduce((sum, line) => sum + line.quantity * line.unitAmountCents, 0);
  if (!Number.isSafeInteger(total) || total <= 0)
    throw new Error('A positive full payment amount is required.');
  return total;
}

export async function createFullPaymentOrder(input: {
  db: any;
  surface: string;
  referenceId: string;
  checkoutAttemptId?: string;
  customerExternalKey: string;
  customerEmail: string;
  fulfillmentType: string;
  fulfillmentPayload: Record<string, unknown>;
  description: string;
  lines: PayPalStoreLine[];
  returnUrl: string;
  cancelUrl: string;
  merchantId?: string;
  idempotencyKey?: string;
}): Promise<{ checkoutUrl: string; providerSessionId: string; totalCents: number }> {
  const totalCents = fullPaymentTotalCents(input.lines);
  const attemptId = input.checkoutAttemptId || input.referenceId;
  const { data: prior, error: lookupError } = await input.db
    .from('full_payment_checkout_sessions')
    .select('id,amount_cents,status,provider_session_id,checkout_url,fulfillment_type,customer_external_key,customer_email')
    .eq('reference_id', input.referenceId)
    .maybeSingle();
  if (lookupError) throw new Error('Checkout attempt could not be verified.');
  if (prior) {
    if (
      Number(prior.amount_cents) !== totalCents ||
      prior.fulfillment_type !== input.fulfillmentType ||
      prior.customer_external_key !== input.customerExternalKey ||
      prior.customer_email?.toLowerCase() !== input.customerEmail.toLowerCase()
    )
      throw new Error('This checkout attempt belongs to different payment terms.');
    if (prior.status === 'paid') throw new Error('This checkout attempt has already been paid.');
    if (prior.provider_session_id && prior.checkout_url)
      return {
        checkoutUrl: prior.checkout_url,
        providerSessionId: prior.provider_session_id,
        totalCents,
      };
  } else {
    const reserved = await input.db.from('full_payment_checkout_sessions').insert({
      reference_id: input.referenceId,
      checkout_attempt_id: attemptId,
      surface: input.surface,
      customer_external_key: input.customerExternalKey,
      customer_email: input.customerEmail.toLowerCase(),
      amount_cents: totalCents,
      provider: 'paypal',
      status: 'pending',
      fulfillment_type: input.fulfillmentType,
      fulfillment_payload: { ...input.fulfillmentPayload, reference_id: input.referenceId, amount_cents: totalCents, billing_provider: 'paypal' },
    });
    if (reserved.error && reserved.error.code !== '23505')
      throw new Error('Checkout attempt could not be reserved.');
    if (reserved.error?.code === '23505') {
      const raced = await input.db.from('full_payment_checkout_sessions')
        .select('id,amount_cents,status,provider_session_id,checkout_url,fulfillment_type,customer_external_key,customer_email')
        .eq('reference_id', input.referenceId).maybeSingle();
      if (raced.error || !raced.data || Number(raced.data.amount_cents) !== totalCents ||
          raced.data.fulfillment_type !== input.fulfillmentType ||
          raced.data.customer_external_key !== input.customerExternalKey ||
          raced.data.customer_email?.toLowerCase() !== input.customerEmail.toLowerCase())
        throw new Error('Checkout attempt could not be verified.');
      if (raced.data.status === 'paid') throw new Error('This checkout attempt has already been paid.');
      if (raced.data.provider_session_id && raced.data.checkout_url)
        return { checkoutUrl: raced.data.checkout_url, providerSessionId: raced.data.provider_session_id, totalCents };
    }
  }
  const paypal = await createPayPalStoreOrder({
    storeOrderId: input.referenceId,
    totalCents,
    lines: input.lines,
    returnUrl: input.returnUrl,
    cancelUrl: input.cancelUrl,
    description: input.description,
    merchantId: input.merchantId,
    idempotencyKey: input.idempotencyKey,
  });
  const saved = await input.db.from('full_payment_checkout_sessions').update({
    provider_session_id: paypal.paypalOrderId,
    checkout_url: paypal.approveUrl,
    fulfillment_payload: { ...input.fulfillmentPayload, reference_id: input.referenceId, amount_cents: totalCents, billing_provider: 'paypal' },
    updated_at: new Date().toISOString(),
  }).eq('reference_id', input.referenceId).eq('status', 'pending');
  if (saved.error) throw new Error('PayPal checkout could not be linked to the order.');
  return {
    checkoutUrl: paypal.approveUrl,
    providerSessionId: paypal.paypalOrderId,
    totalCents,
  };
}
