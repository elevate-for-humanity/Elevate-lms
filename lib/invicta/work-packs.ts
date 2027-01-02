import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { InvictaProductMetadata } from './checkout-gate';
import { INVICTA_APP_SLUG } from './plans';

/** The fulfillment metadata a product row carries (same shape checkout-gate reads). */
function productMetadataOf(product: { metadata?: unknown }): InvictaProductMetadata {
  return product.metadata && typeof product.metadata === 'object'
    ? (product.metadata as InvictaProductMetadata)
    : {};
}

/**
 * Invicta WORK-credit packs — the purchasable source for the Browser's
 * purse (owner rulings, Dec 28, 2026, 10:07–10:09 ET).
 *
 * Work credits live in their own wallet (app_slug 'invicta-work') and
 * are spent only when the Browser goes outside the app and works for
 * the customer, at a flat 5 work credits per Browser job. The packs
 * below are real store products (public.products, seeded by
 * 20261228160000_invicta_work_credit_packs.sql, category
 * 'invicta-work-credits'); the products table is the price source at
 * checkout and fulfillment, exactly as it is for the regular packs.
 * This module's catalog is a mirror for tests and display copy — the
 * lockdown suite (§22) pins it against the migration so the two can
 * never drift.
 *
 * HER PRICES (premium — she picked them): $2 per work credit —
 * 25 for $50, 100 for $200, 250 for $500 — so one Browser job costs
 * the customer $10 at the standard price. The regular packs
 * (25/$25, 100/$100, 250/$250) are a different shelf and are not
 * touched by anything in this module.
 *
 * THE AUTOPAY DEAL (her ruling, same message): "If they set up
 * automatic drafts then they should get a deal on the packs." A
 * customer with automatic drafts active buys work-credit packs at
 * HALF the premium price — 25/$25, 100/$100, 250/$250. Both prices
 * are stated openly on the pack surface; the deal is applied
 * automatically at cart checkout when it is active — no code, no
 * hidden condition, nothing cute.
 */

export const INVICTA_WORK_PACK_CATEGORY = 'invicta-work-credits';

export interface InvictaWorkPack {
  slug: string;
  credits: number;
  /** Standard (premium) price — what a customer without automatic drafts pays. */
  priceCents: number;
  /** Autopay-deal price — exactly half the standard price. */
  autopayPriceCents: number;
}

export const INVICTA_WORK_PACKS: readonly InvictaWorkPack[] = [
  { slug: 'invicta-work-credits-25', credits: 25, priceCents: 5000, autopayPriceCents: 2500 },
  { slug: 'invicta-work-credits-100', credits: 100, priceCents: 20000, autopayPriceCents: 10000 },
  { slug: 'invicta-work-credits-250', credits: 250, priceCents: 50000, autopayPriceCents: 25000 },
] as const;

/** Ledger operation a work-pack purchase grants under (fulfillment). */
export const INVICTA_WORK_PACK_PURCHASE_OPERATION = 'work_credit_pack_purchase';

/** A product is a work-credit pack when its fulfillment metadata says so. */
export function isWorkCreditPackProduct(product: { metadata?: unknown }): boolean {
  const metadata = productMetadataOf(product);
  return (
    metadata.app_slug === INVICTA_APP_SLUG &&
    metadata.kind === 'credit_pack' &&
    metadata.purse === 'work'
  );
}

/**
 * The autopay-deal unit price a work-pack product row carries
 * (metadata.autopay_price_cents, seeded with the product). Returns
 * null when the row carries no usable deal price — the standard price
 * then simply stands, deal or no deal.
 */
export function workPackAutopayUnitPriceCents(product: { metadata?: unknown }): number | null {
  if (!isWorkCreditPackProduct(product)) return null;
  const value = productMetadataOf(product).autopay_price_cents;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

/**
 * The checkout discount the autopay deal gives on a set of cart lines,
 * in cents: per work-pack line, (standard unit − deal unit) × quantity.
 * Zero when the deal is not active, zero for every non-work-pack line,
 * and never negative — a deal price at or above the standard price
 * discounts nothing. Pure: the caller resolves each line's standard
 * unit price from the product row (the cart's catalog price).
 */
export function sumWorkPackAutopayDiscountCents(
  lines: Array<{
    unitPriceCents: number;
    autopayUnitPriceCents: number | null;
    quantity: number;
  }>,
  autopayActive: boolean,
): number {
  if (!autopayActive) return 0;
  let total = 0;
  for (const line of lines) {
    if (line.autopayUnitPriceCents == null) continue;
    const perUnit = line.unitPriceCents - line.autopayUnitPriceCents;
    if (perUnit <= 0) continue;
    const quantity = Number.isInteger(line.quantity) && line.quantity > 0 ? line.quantity : 0;
    total += perUnit * quantity;
  }
  return total;
}

/** Paid Invicta plans — a trial row is never a billing relationship. */
export const INVICTA_AUTOPAY_DEAL_PLANS: readonly string[] = [
  'invicta-personal',
  'invicta-pro',
  'invicta-business',
];

export type InvictaAutopayDeal = {
  active: boolean;
  /** How the customer qualifies — named so surfaces and receipts can say it plainly. */
  via: 'subscription' | 'automatic_schedule' | null;
};

/**
 * Does this customer have automatic drafts on? (Owner ruling,
 * Dec 28, 2026: the pack deal belongs to customers who set up
 * automatic drafts.) Two records in the platform say yes:
 *
 *  - 'subscription': an ACTIVE Invicta subscription on a paid plan.
 *    Subscribing is the customer setting up the recurring billing
 *    relationship — the platform bills it monthly through its
 *    billing schedule and recurring sweep. A trial is not a billing
 *    relationship and never qualifies; neither does pay-as-you-go
 *    credit standing.
 *  - 'automatic_schedule': a live automatic-collection billing
 *    schedule for the customer's Invicta subscription
 *    (collection_mode 'automatic' with the provider agreement
 *    'active') — the literal automatic-draft agreement, which
 *    qualifies even if the app-subscription row has not caught up.
 *
 * Fails closed: any read error reads as no deal, so a billing-store
 * hiccup charges the openly-stated standard price and never breaks
 * checkout.
 */
export async function getInvictaAutopayDeal(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaAutopayDeal> {
  try {
    const { data: subscription, error } = await db
      .from('user_app_subscriptions')
      .select('plan, status, current_period_end')
      .eq('user_id', userId)
      .eq('app_slug', INVICTA_APP_SLUG)
      .maybeSingle();
    if (!error && subscription?.status === 'active' && INVICTA_AUTOPAY_DEAL_PLANS.includes(subscription.plan)) {
      const periodEndMs = subscription.current_period_end
        ? new Date(subscription.current_period_end).getTime()
        : NaN;
      if (!Number.isFinite(periodEndMs) || periodEndMs > Date.now()) {
        return { active: true, via: 'subscription' };
      }
    }

    const { data: schedule, error: scheduleError } = await db
      .from('billing_schedules')
      .select('id')
      .eq('customer_external_key', `user:${userId}`)
      .eq('canonical_product_key', `individual-app-${INVICTA_APP_SLUG}`)
      .eq('fulfillment_type', 'individual_app_subscription')
      .eq('status', 'active')
      .eq('collection_mode', 'automatic')
      .eq('provider_status', 'active')
      .limit(1)
      .maybeSingle();
    if (!scheduleError && schedule?.id) {
      return { active: true, via: 'automatic_schedule' };
    }
    return { active: false, via: null };
  } catch {
    return { active: false, via: null };
  }
}
