import { dedicatedPurchasePath } from './assisted-purchase';

type PriceFields = { price?: number | string | null; price_cents?: number | null };
type SaleTerms = {
  slug?: string | null;
  type?: string | null;
  is_active?: boolean | null;
  billing_type?: string | null;
  requires_approval?: boolean | null;
  currency?: string | null;
};

export function catalogUnitPriceCents(product: PriceFields): number | null {
  const cents = product.price_cents ?? (product.price == null ? null : Math.round(Number(product.price) * 100));
  return cents != null && Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

// Generic QuickBooks cart invoices are one-time USD sales. Subscriptions and
// approval-required offers use their dedicated purchase and delivery flows.
export function isOneTimeCartProduct(product: SaleTerms): boolean {
  return product.is_active === true && !product.requires_approval && !dedicatedPurchasePath(product) &&
    (product.billing_type == null || product.billing_type === 'one_time') &&
    product.type !== 'subscription' && (product.currency ?? 'USD').toUpperCase() === 'USD';
}

export function requiresCartShipping(product: { type?: string | null; requires_shipping?: boolean | null }): boolean {
  return product.requires_shipping === true || product.type === 'physical';
}

export function hasCartStock(product: { track_inventory?: boolean | null; inventory_quantity?: number | null }, quantity: number): boolean {
  return !product.track_inventory || (product.inventory_quantity != null && product.inventory_quantity >= quantity);
}
