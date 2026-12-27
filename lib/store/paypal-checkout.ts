import 'server-only';

import { payPalRequest } from '@/lib/integrations/paypal-client';

/**
 * PayPal Orders v2 for one-time store cart purchases.
 *
 * This extends the existing PayPal REST client (lib/integrations/paypal-client,
 * already used for tuition subscriptions and payouts) to the store. It does
 * not depend on QuickBooks in any way: a store buyer can pay by PayPal while
 * the QuickBooks webhook verifier token is still missing.
 */

export type PayPalStoreLine = {
  name: string;
  quantity: number;
  unitAmountCents: number;
};

export type PayPalCaptureSummary = {
  paypalOrderId: string;
  captureId: string | null;
  status: string;
  amountCents: number | null;
  currency: string | null;
  customId: string | null;
  payerEmail: string | null;
};

export function centsToPayPalValue(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 1) throw new Error('A positive amount is required.');
  return (cents / 100).toFixed(2);
}

export function payPalValueToCents(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const cents = Math.round(Number(value) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

type PayPalOrderBody = {
  id?: string;
  status?: string;
  links?: Array<{ rel?: string; href?: string }>;
  purchase_units?: Array<{
    custom_id?: string;
    amount?: { value?: string; currency_code?: string };
    payments?: {
      captures?: Array<{
        id?: string;
        status?: string;
        custom_id?: string;
        amount?: { value?: string; currency_code?: string };
      }>;
    };
  }>;
  payer?: { email_address?: string };
};

export function summarizePayPalOrder(body: PayPalOrderBody): PayPalCaptureSummary {
  const unit = body.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  return {
    paypalOrderId: String(body.id || ''),
    captureId: capture?.id ? String(capture.id) : null,
    status: String(capture?.status || body.status || ''),
    amountCents: payPalValueToCents(capture?.amount?.value ?? unit?.amount?.value),
    currency: capture?.amount?.currency_code || unit?.amount?.currency_code || null,
    customId: capture?.custom_id || unit?.custom_id || null,
    payerEmail: body.payer?.email_address || null,
  };
}

/** A capture PayPal refused: the buyer must retry with another funding source. */
export function isPayPalDecline(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '');
  return /INSTRUMENT_DECLINED|PAYER_ACTION_REQUIRED|declined|denied/i.test(message);
}

export async function createPayPalStoreOrder(input: {
  storeOrderId: string;
  totalCents: number;
  lines: PayPalStoreLine[];
  returnUrl: string;
  cancelUrl: string;
  description?: string;
  merchantId?: string;
  idempotencyKey?: string;
  /** Gross line total before a promo discount (defaults to totalCents). */
  itemTotalCents?: number;
  /** Promo discount in cents; sent as the breakdown's discount component. */
  discountCents?: number;
}): Promise<{ paypalOrderId: string; approveUrl: string }> {
  const itemTotalCents = input.itemTotalCents ?? input.totalCents;
  const discountCents = input.discountCents ?? 0;
  const body = await payPalRequest<PayPalOrderBody>('/v2/checkout/orders', {
    method: 'POST',
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [
        {
          custom_id: input.storeOrderId,
          description: (input.description || `Elevate store order ${input.storeOrderId}`).slice(0, 127),
          ...(input.merchantId ? { payee: { merchant_id: input.merchantId } } : {}),
          amount: {
            currency_code: 'USD',
            value: centsToPayPalValue(input.totalCents),
            breakdown: {
              item_total: { currency_code: 'USD', value: centsToPayPalValue(itemTotalCents) },
              ...(discountCents > 0
                ? { discount: { currency_code: 'USD', value: centsToPayPalValue(discountCents) } }
                : {}),
            },
          },
          items: input.lines.map((line) => ({
            name: line.name.slice(0, 127),
            quantity: String(line.quantity),
            unit_amount: { currency_code: 'USD', value: centsToPayPalValue(line.unitAmountCents) },
          })),
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: 'Elevate for Humanity',
            user_action: 'PAY_NOW',
            return_url: input.returnUrl,
            cancel_url: input.cancelUrl,
          },
        },
      },
    }),
  }, input.idempotencyKey || `store-order:${input.storeOrderId}`);
  const approveUrl = body.links?.find((link) => link.rel === 'payer-action' || link.rel === 'approve')?.href;
  if (!body.id || !approveUrl) throw new Error('PayPal did not return an approval link.');
  return { paypalOrderId: String(body.id), approveUrl };
}

/** Read a PayPal order back without capturing (recovery sweep, diagnostics). */
export async function getPayPalStoreOrder(paypalOrderId: string): Promise<PayPalCaptureSummary> {
  const body = await payPalRequest<PayPalOrderBody>(
    `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`,
    { method: 'GET' },
  );
  return summarizePayPalOrder(body);
}

export async function capturePayPalStoreOrder(paypalOrderId: string): Promise<PayPalCaptureSummary> {
  try {
    const body = await payPalRequest<PayPalOrderBody>(
      `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`,
      { method: 'POST', body: '{}' },
      `store-capture:${paypalOrderId}`,
    );
    return summarizePayPalOrder(body);
  } catch (error) {
    // A return-page refresh or webhook race can capture twice; PayPal then
    // refuses the second capture. Read the order back and let the caller
    // verify the completed capture instead of failing a paid order.
    const message = error instanceof Error ? error.message : '';
    if (!/ORDER_ALREADY_CAPTURED|already been captured/i.test(message)) throw error;
    return getPayPalStoreOrder(paypalOrderId);
  }
}

export async function refundPayPalCapture(input: {
  captureId: string;
  amountCents: number;
  note?: string;
}): Promise<{ providerRefundId: string; status: string }> {
  const body = await payPalRequest<{ id?: string; status?: string }>(
    `/v2/payments/captures/${encodeURIComponent(input.captureId)}/refund`,
    {
      method: 'POST',
      body: JSON.stringify({
        amount: { currency_code: 'USD', value: centsToPayPalValue(input.amountCents) },
        ...(input.note ? { note_to_payer: input.note.slice(0, 255) } : {}),
      }),
    },
    `store-refund:${input.captureId}:${input.amountCents}`,
  );
  if (!body.id) throw new Error('PayPal did not return a refund ID.');
  return { providerRefundId: String(body.id), status: String(body.status || 'PENDING') };
}
