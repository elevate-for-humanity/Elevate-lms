/**
 * Invicta Google Play Billing — product catalog and purchase-state logic.
 *
 * Owner ruling (Dec 27, 2026, 06:12 ET): customers may buy Invicta
 * subscriptions INSIDE the Play app through Google Play Billing. Google
 * keeps its subscription fee on in-app-originated sales; the web
 * checkout (QuickBooks/PayPal rails) is untouched — this is a second
 * register, not a replacement.
 *
 * The Play product IDs below are the contract with Play Console: the
 * console products must be created with EXACTLY these IDs and prices.
 * Prices are asserted here only so the console checklist and the code
 * can never silently disagree; at grant time the server re-reads the
 * plan from the DB catalog (subscription_plans via lib/invicta/plans)
 * and the product->plan mapping is fixed in this file — a client can
 * never name its own plan or price.
 */

export const INVICTA_PLAY_PACKAGE_NAME = 'com.elevateforhumanity.invicta';

export interface InvictaPlayBillingProduct {
  /** Play Console subscription product ID (immutable once created). */
  playProductId: string;
  /** subscription_plans.slug the verified purchase activates. */
  planSlug: string;
  /** Console list price, USD monthly — must match subscription_plans. */
  priceCents: number;
  displayPrice: string;
}

export const INVICTA_PLAY_BILLING_PRODUCTS: readonly InvictaPlayBillingProduct[] = [
  { playProductId: 'invicta_personal_monthly', planSlug: 'invicta-personal', priceCents: 2000, displayPrice: '$20.00' },
  { playProductId: 'invicta_pro_monthly', planSlug: 'invicta-pro', priceCents: 6000, displayPrice: '$60.00' },
  { playProductId: 'invicta_business_monthly', planSlug: 'invicta-business', priceCents: 12000, displayPrice: '$120.00' },
] as const;

export function playBillingProductById(
  playProductId: string,
): InvictaPlayBillingProduct | null {
  return INVICTA_PLAY_BILLING_PRODUCTS.find((p) => p.playProductId === playProductId) ?? null;
}

export function playBillingProductForPlan(
  planSlug: string,
): InvictaPlayBillingProduct | null {
  return INVICTA_PLAY_BILLING_PRODUCTS.find((p) => p.planSlug === planSlug) ?? null;
}

/** The Digital Goods API store backend identifier for Google Play. */
export const GOOGLE_PLAY_BILLING_SERVICE = 'https://play.google.com/billing';

/** Shape of the Android Publisher API subscriptionsv2 resource (the
 * fields this platform relies on; Google may send more). */
export interface GoogleSubscriptionResource {
  kind?: string;
  regionCode?: string;
  startTime?: string;
  subscriptionState?: string;
  latestOrderId?: string;
  acknowledgementState?: string;
  userCancellationTimeMillis?: string;
  lineItems?: Array<{
    productId?: string;
    expiryTime?: string;
    autoRenewingPlan?: { autoRenewEnabled?: boolean };
  }>;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
}

export interface InterpretedGoogleSubscription {
  /** True only when Google's own record says the buyer is entitled NOW. */
  grantable: boolean;
  /** Google subscriptionState, verbatim ('UNKNOWN' when absent). */
  state: string;
  /** The product on the resource's first line item, when present. */
  productId: string | null;
  latestOrderId: string | null;
  startTime: string | null;
  expiryTime: string | null;
  /** User cancelled but the paid period is still running: entitlement
   * continues to expiryTime; nothing is owed and nothing is cut early. */
  cancelAtPeriodEnd: boolean;
  acknowledgementPending: boolean;
}

/**
 * Decide what a subscriptionsv2 resource entitles. Pure and total: any
 * shape Google returns maps to a decision, and only ACTIVE and
 * IN_GRACE_PERIOD (Google's own definition of "still entitled") grant.
 * ON_HOLD, PAUSED, EXPIRED and every unknown state grant nothing.
 */
export function interpretGoogleSubscription(
  resource: GoogleSubscriptionResource | null | undefined,
  expectedProductId: string,
): InterpretedGoogleSubscription {
  const state = resource?.subscriptionState ?? 'UNKNOWN';
  const line = resource?.lineItems?.[0];
  const productId = line?.productId ?? null;
  const grantable =
    Boolean(resource) &&
    (state === 'SUBSCRIPTION_STATE_ACTIVE' || state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD') &&
    productId === expectedProductId;
  return {
    grantable,
    state,
    productId,
    latestOrderId: resource?.latestOrderId ?? null,
    startTime: resource?.startTime ?? null,
    expiryTime: line?.expiryTime ?? null,
    cancelAtPeriodEnd: Boolean(resource?.userCancellationTimeMillis),
    acknowledgementPending:
      resource?.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING',
  };
}
