import { redirect } from 'next/navigation';
import { dedicatedPurchasePath } from '@/lib/store/assisted-purchase';
import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { catalogUnitPriceCents, hasCartStock, isOneTimeCartProduct, requiresCartShipping } from '@/lib/store/cart-product';
import { parseIndividualAppCartProduct, resolveCartAddParam } from '@/lib/store/resolve-cart-add';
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
      .select('id,slug,name,description,image_url,price,price_cents,currency,type,is_active,billing_type,requires_shipping,track_inventory,inventory_quantity,requires_approval')
      .eq('slug', slug).eq('is_active', true).maybeSingle();
    const destination = row && dedicatedPurchasePath(row);
    if (destination) redirect(destination);
    const cents = row && catalogUnitPriceCents(row);
    if (row && cents != null && cents > 0 && isOneTimeCartProduct(row) && hasCartStock(row, 1)) {
      const shipping = requiresCartShipping(row);
      catalogProduct = {
        id: row.id, slug: row.slug, name: row.name, price: cents / 100,
        category: shipping ? 'physical-product' : row.type === 'license' ? 'license' : 'template',
        description: row.description || '',
        image: typeof row.image_url === 'string' && row.image_url.startsWith('/') && !row.image_url.startsWith('//')
          ? row.image_url : '/images/pages/store-hero.webp',
        inStock: true, featured: false, digital: !shipping,
      };
    } else if (!row) {
      const appPlan = resolveCartAddParam(slug);
      if (appPlan && parseIndividualAppCartProduct(appPlan.id)) catalogProduct = appPlan;
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <StoreCartView checkoutError={checkoutError} addParam={add ?? null} catalogProduct={catalogProduct} />
    </div>
  );
}
