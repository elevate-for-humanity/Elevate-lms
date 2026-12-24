import { NextResponse } from 'next/server';

type Replacement = {
  destination: string;
  reason: string;
};

/**
 * Permanent fail-closed response for URLs that previously created charges on
 * retired payment rails. Historical reads and signed webhook reconciliation
 * remain separate.
 */
export function retiredLegacyCheckout({ destination, reason }: Replacement) {
  return NextResponse.json(
    {
      error: 'This legacy checkout has been retired.',
      code: 'LEGACY_CHECKOUT_RETIRED',
      billingProvider: 'paypal',
      destination,
      reason: `${reason.replace(/QuickBooks/gi, 'PayPal full-payment')} Full payment is required through the canonical PayPal checkout.`,
    },
    {
      status: 410,
      headers: {
        'Cache-Control': 'no-store',
        'X-Elevate-Billing-Provider': 'paypal',
      },
    },
  );
}
