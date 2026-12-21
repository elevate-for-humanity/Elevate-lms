import { dedicatedPurchasePath } from './assisted-purchase';

type PriceFields = { price?: number | string | null; price_cents?: number | null };
type SaleTerms = {
  slug?: string | null;
  type?: string | null;
  is_active?: boolean | null;
  billing_type?: string | null;
  recurring_interval?: string | null;
  requires_approval?: boolean | null;
  currency?: string | null;
};

export function catalogUnitPriceCents(product: PriceFields): number | null {
  const cents = product.price_cents ?? (product.price == null ? null : Math.round(Number(product.price) * 100));
  return cents != null && Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

// Generic QuickBooks cart invoices are USD sales. Approval-required and
// dedicated-delivery offers keep their own flows.
export function isOneTimeCartProduct(product: SaleTerms): boolean {
  return product.is_active === true && !product.requires_approval && !dedicatedPurchasePath(product) &&
    (product.billing_type == null || product.billing_type === 'one_time') &&
    product.type !== 'subscription' && (product.currency ?? 'USD').toUpperCase() === 'USD';
}

export function isSubscriptionCartProduct(product: SaleTerms): boolean {
  return product.is_active === true && !product.requires_approval && !dedicatedPurchasePath(product) &&
    (product.billing_type === 'subscription' || product.type === 'subscription') &&
    (product.recurring_interval == null || product.recurring_interval === 'month' || product.recurring_interval === 'year') &&
    (product.currency ?? 'USD').toUpperCase() === 'USD';
}

/**
 * Everything the cart can actually sell: one-time products plus subscription
 * products. A subscription item's first period is paid at checkout; its
 * recurring billing_schedule is created on verified-payment fulfillment and
 * renewals are invoiced by the recurring sweep (QuickBooks manual invoice,
 * no automatic card debit).
 */
export function isPurchasableCartProduct(product: SaleTerms): boolean {
  return isOneTimeCartProduct(product) || isSubscriptionCartProduct(product);
}

export function requiresCartShipping(product: { type?: string | null; requires_shipping?: boolean | null }): boolean {
  return product.requires_shipping === true || product.type === 'physical';
}

export function hasCartStock(product: { track_inventory?: boolean | null; inventory_quantity?: number | null }, quantity: number): boolean {
  return !product.track_inventory || (product.inventory_quantity != null && product.inventory_quantity >= quantity);
}
