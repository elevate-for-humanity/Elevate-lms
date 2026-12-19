import { redirect } from 'next/navigation';
import { dedicatedPurchasePath } from '@/lib/store/assisted-purchase';
import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { catalogUnitPriceCents, hasCartStock, isPurchasableCartProduct, requiresCartShipping } from '@/lib/store/cart-product';
import { resolveCartAddParam } from '@/lib/store/resolve-cart-add';
import type { StoreProduct } from '@/lib/store/products';
import StoreCartView from '@/components/store/StoreCartView';

export const metadata: Metadata = {
  title: 'Shopping Cart',
  description: 'Review your cart and proceed to secure checkout.',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

const CART_ERROR_MESSAGES: Record<string, string> = {
  'payment-unavailable': 'Checkout is temporarily unavailable. Please try again later or contact support.',
  'payment-cancelled': 'Your payment was cancelled. No charge was made; your cart is unchanged.',
  'checkout-failed': 'We could not start your checkout session. Please try again.',
  'cart-update-invalid': 'That cart quantity was not valid.',
  'cart-update-failed': 'We could not update that cart item. Please try again.',
  'cart-remove-invalid': 'That cart item could not be identified.',
  'cart-remove-failed': 'We could not remove that cart item. Please try again.',
};

export default async function CartPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; add?: string }>;
}) {
  const { error, add } = await searchParams;
  const checkoutError = error
    ? (CART_ERROR_MESSAGES[error] ?? 'Something went wrong. Please try again.')
    : null;

  const slug = add?.trim().toLowerCase();
  let catalogProduct: StoreProduct | null = null;
  if (slug && /^[a-z0-9-]{1,160}$/.test(slug)) {
    const db = await createClient();
    const { data: row } = await db.from('products')
      .select('id,slug,name,description,image_url,price,price_cents,currency,type,is_active,billing_type,recurring_interval,requires_shipping,track_inventory,inventory_quantity,requires_approval')
      .eq('slug', slug).eq('is_active', true).maybeSingle();
    const destination = row && dedicatedPurchasePath(row);
    if (destination) redirect(destination);
    const cents = row && catalogUnitPriceCents(row);
    if (row && cents != null && cents > 0 && isPurchasableCartProduct(row) && hasCartStock(row, 1)) {
      const shipping = requiresCartShipping(row);
      catalogProduct = {
        id: row.id, slug: row.slug, name: row.name, price: cents / 100,
        category: shipping ? 'physical-product' : row.type === 'license' ? 'license' : 'template',
        description: row.description || '',
        image: typeof row.image_url === 'string' && row.image_url.startsWith('/') && !row.image_url.startsWith('//')
          ? row.image_url : '/images/pages/store-hero.webp',
        inStock: true, featured: false, digital: !shipping,
      };
    } else {
      // Dec 7, 2026 store fix: the fallback used to run only when NO DB row
      // existed, and even then its result was discarded unless it was an
      // individual-app plan — so workbooks, the HVAC bundle, STORE_PRODUCTS
      // and legacy slugs all dead-ended at "unavailable for cart checkout"
      // even though resolveCartAddParam resolves them and the server
      // checkout route revalidates every item anyway. Any slug the DB-row
      // branch did not turn into a cart product now falls through to the
      // full resolver.
      catalogProduct = resolveCartAddParam(slug);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <StoreCartView checkoutError={checkoutError} addParam={add ?? null} catalogProduct={catalogProduct} />
    </div>
  );
}
