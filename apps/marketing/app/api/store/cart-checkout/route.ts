import { HVAC_STORE_BUNDLE } from '@/lib/store/hvac-course-product';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { catalogUnitPriceCents, hasCartStock, isOneTimeCartProduct, requiresCartShipping } from '@/lib/store/cart-product';
import { quickBooksPaymentHref } from '@/lib/store/customer-billing';
import { dedicatedPurchasePath } from '@/lib/store/assisted-purchase';
import { readCartShippingAddress } from '@/lib/store/shipping-address';
import { checkoutSnapshotsMatch } from '@/lib/store/checkout-snapshot.mjs';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type CartProduct = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price: number | string;
  price_cents: number | null;
  currency: string | null;
  type: string | null;
  is_active: boolean | null;
  billing_type: string | null;
  requires_approval: boolean | null;
  requires_shipping: boolean | null;
  track_inventory: boolean | null;
  inventory_quantity: number | null;
};

type CartRow = {
  id: string;
  quantity: number;
  updated_at?: string | null;
  product: CartProduct | null;
};

export async function POST(request: NextRequest) {
  const sessionClient = await createClient();
  const verifiedSession = await getVerifiedUser(sessionClient);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;

  if (!user?.id || !user.email) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  let db;
  try {
    db = await requireAdminClient();
  } catch {
    return NextResponse.json(
      { error: 'Checkout service is temporarily unavailable.' },
      { status: 503 },
    );
  }

  const requestBody = await request.json().catch(() => ({}));
  const checkoutAttemptId =
    typeof requestBody?.checkoutAttemptId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestBody.checkoutAttemptId)
      ? requestBody.checkoutAttemptId
      : null;
  if (!checkoutAttemptId)
    return NextResponse.json(
      { error: 'A valid checkout attempt ID is required.' },
      { status: 400 },
    );
  const hasBrowserCart = Object.prototype.hasOwnProperty.call(requestBody, 'items');
  const rawItems = requestBody?.items;
  if (hasBrowserCart && (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 25 ||
    rawItems.some((item: any) => !item || typeof item.slug !== 'string' || !item.slug.trim() ||
      !Number.isInteger(item.quantity ?? 1) || (item.quantity ?? 1) < 1 || (item.quantity ?? 1) > 10)))
    return NextResponse.json({ error: 'Cart contains an invalid item or quantity.' }, { status: 400 });
  const requestedItems: { slug: string; quantity: number }[] = hasBrowserCart
    ? rawItems.map((item: { slug: string; quantity?: number }) => ({
        slug: item.slug.trim().toLowerCase(), quantity: item.quantity ?? 1,
      })) : [];
  if (new Set(requestedItems.map(item => item.slug)).size !== requestedItems.length)
    return NextResponse.json({ error: 'Cart contains duplicate products.' }, { status: 400 });

  // Server-side product rows are always the source of truth. The browser cart
  // sends only slugs and quantities; names, prices, availability, inventory,
  // shipping and product IDs are reloaded here before QuickBooks invoicing.
  let cart: CartRow[];

  // Public product pages use the browser cart so buyers can shop before signing
  // in. Its explicit contents take precedence over an older saved cart. Resolve
  // every item against the canonical product rows before creating an invoice.
  if (hasBrowserCart) {
    const requestedSlugs = [...new Set(requestedItems.map((item: { slug: string }) => item.slug))];
    const { data: resolvedProducts, error: productError } = await db
      .from('products')
      .select(
        'id, slug, name, description, price, price_cents, currency, type, billing_type, requires_approval, is_active, requires_shipping, track_inventory, inventory_quantity',
      )
      .in('slug', requestedSlugs);

    if (productError) {
      return NextResponse.json(
        { error: 'Unable to validate the selected products.' },
        { status: 500 },
      );
    }

    const bySlug = new Map(
      ((resolvedProducts ?? []) as CartProduct[]).map((product) => [
        product.slug.toLowerCase(),
        product,
      ]),
    );
    const unresolved = requestedSlugs.filter((slug: string) => !bySlug.has(slug));
    if (unresolved.length) {
      return NextResponse.json(
        { error: 'One or more selected products are not available for secure checkout.' },
        { status: 409 },
      );
    }

    cart = requestedItems.map((item: { slug: string; quantity: number }, index: number) => ({
      id: `browser-cart-${index}`,
      quantity: item.quantity,
      product: bySlug.get(item.slug) ?? null,
    }));
  } else {
    const { data: storedCart, error: cartError } = await db
      .from('cart_items')
      .select(
        `id, quantity, updated_at, product:products(
          id, slug, name, description, price, price_cents, currency, type, billing_type, requires_approval,
          is_active, requires_shipping, track_inventory, inventory_quantity
        )`,
      )
      .eq('user_id', user.id)
      .order('created_at', { ascending: true });

    if (cartError) {
      return NextResponse.json({ error: 'Unable to load your cart.' }, { status: 500 });
    }

    cart = (storedCart ?? []) as unknown as CartRow[];
  }

  if (cart.length < 1 || cart.length > 25) {
    return NextResponse.json({ error: 'Cart must contain 1-25 items' }, { status: 400 });
  }

  for (const row of cart) {
    const product = row.product;
    const quantity = Number(row.quantity || 0);
    const destination = product?.is_active && dedicatedPurchasePath(product);
    if (destination) return NextResponse.json({ error: 'This item uses a dedicated purchase or delivery process.', productUrl: destination }, { status: 409 });
    if (!product?.id || !isOneTimeCartProduct(product)) {
      return NextResponse.json(
        { error: 'One or more products are unavailable for one-time checkout.' },
        { status: 409 },
      );
    }
    if (product.id === HVAC_STORE_BUNDLE.id && quantity !== 1) {
      return NextResponse.json({ error: 'This HVAC bundle is licensed to one learner. Choose quantity 1.' }, { status: 400 });
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
      return NextResponse.json({ error: `Invalid quantity for ${product.name}.` }, { status: 400 });
    }
    if (!hasCartStock(product, quantity)) {
      return NextResponse.json(
        { error: `${product.name} does not have enough inventory.` },
        { status: 409 },
      );
    }
    if ((catalogUnitPriceCents(product) ?? 0) < 1) {
      return NextResponse.json(
        { error: `${product.name} does not have a valid price.` },
        { status: 409 },
      );
    }
  }

  const requiresShipping = cart.some(row => row.product && requiresCartShipping(row.product));

  const snapshot = cart.map(({ id, updated_at, product, quantity }) => {
    const item = product as CartProduct;
    return {
      cart_item_id: hasBrowserCart ? null : id,
      cart_item_updated_at: hasBrowserCart ? null : updated_at ?? null,
      product_id: item.id,
      slug: item.slug,
      name: item.name,
      unit_price_cents: catalogUnitPriceCents(item)!,
      quantity,
      type: item.type,
      requires_shipping: requiresCartShipping(item),
      track_inventory: Boolean(item.track_inventory),
    };
  });
  const totalCents = snapshot.reduce((sum, item) => sum + item.unit_price_cents * item.quantity, 0);

  const priorOrder = await db
    .from('store_orders')
    .select('id,user_id,total_cents,items,status,shipping_address')
    .eq('checkout_attempt_id', checkoutAttemptId)
    .maybeSingle();
  if (priorOrder.error)
    return NextResponse.json({ error: 'Unable to verify this checkout attempt.' }, { status: 500 });
  if (
    priorOrder.data &&
    (priorOrder.data.user_id !== user.id || Number(priorOrder.data.total_cents) !== totalCents ||
      !checkoutSnapshotsMatch(priorOrder.data.items, snapshot))
  )
    return NextResponse.json(
      { error: 'This checkout attempt belongs to a different cart.' },
      { status: 409 },
    );
  if (priorOrder.data?.status && !['pending', 'failed'].includes(priorOrder.data.status)) {
    return NextResponse.json({ error: 'This order is no longer awaiting checkout. Review it in My purchases.' }, { status: 409 });
  }
  const { data: profile, error: profileError } = await db.from('profiles')
    .select('full_name,address,city,state,zip_code').eq('id', user.id).maybeSingle();
  const previousAddress = readCartShippingAddress(priorOrder.data?.shipping_address);
  const hasEnteredAddress = requestBody.shippingAddress != null;
  const shippingAddress = requiresShipping
    ? readCartShippingAddress(hasEnteredAddress ? requestBody.shippingAddress : previousAddress ?? profile)
    : null;
  if (requiresShipping && !shippingAddress) {
    if (profileError && !hasEnteredAddress)
      return NextResponse.json({ error: 'Unable to load your saved address. Enter the delivery address to continue.', needsShippingAddress: true }, { status: 422 });
    return NextResponse.json({ error: 'Enter a complete shipping address to continue.', needsShippingAddress: true }, { status: 422 });
  }
  if (previousAddress && JSON.stringify(shippingAddress) !== JSON.stringify(previousAddress))
    return NextResponse.json({ error: 'This checkout attempt already has a different shipping address.' }, { status: 409 });

  const orderResult = priorOrder.data
    ? { data: { id: priorOrder.data.id }, error: null }
    : await db
        .from('store_orders')
        .insert({
          user_id: user.id,
          status: 'pending',
          total_cents: totalCents,
          items: snapshot,
          ...(shippingAddress ? { shipping_address: shippingAddress } : {}),
          checkout_attempt_id: checkoutAttemptId,
          notes: 'Server cart snapshot created before QuickBooks invoice',
        })
        .select('id')
        .single();
  const { data: pendingOrder, error: orderError } = orderResult;
  if (priorOrder.data)
    await db
      .from('store_orders')
      .update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('id', priorOrder.data.id)
      .eq('status', 'failed');

  if (orderError || !pendingOrder?.id) {
    logger.error('[store/cart-checkout] pending order insert failed', orderError ?? undefined, {
      userId: user.id,
    });
    return NextResponse.json({ error: 'Unable to prepare your order.' }, { status: 500 });
  }

  const lineItems = cart.map(({ product, quantity }) => {
    const item = product as CartProduct;
    return {
      canonicalKey: `store-${item.slug}`,
      name: item.name,
      description: (item.description || '').slice(0, 500) || undefined,
      unitAmountCents: catalogUnitPriceCents(item)!,
      quantity,
    };
  });

  try {
    const invoice = await createQuickBooksBillingProvider(db).createManualInvoice({
      idempotencyKey: `store-order:${pendingOrder.id}`,
      customer: {
        externalKey: `user:${user.id}`,
        displayName: profile?.full_name || user.email,
        email: user.email,
      },
      lines: lineItems,
      dueDate: new Date().toISOString().slice(0, 10),
      memo: `Elevate store order ${pendingOrder.id}`,
      fulfillment: {
        type: 'store_order',
        payload: {
          store_order_id: pendingOrder.id,
          user_id: user.id,
          amount_cents: totalCents,
          shipping_address: shippingAddress,
        },
      },
    });
    const checkoutUrl = quickBooksPaymentHref(invoice.paymentUrl);
    if (!checkoutUrl)
      throw new Error('QuickBooks created the invoice but online payment links are not enabled.');

    const { error: sessionUpdateError } = await db
      .from('store_orders')
      .update({
        billing_provider: 'quickbooks',
        provider_invoice_id: invoice.providerInvoiceId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', pendingOrder.id)
      .eq('status', 'pending');
    if (sessionUpdateError) {
      logger.error(
        '[store/cart-checkout] failed to persist QuickBooks invoice ID',
        sessionUpdateError,
        {
          orderId: pendingOrder.id,
          providerInvoiceId: invoice.providerInvoiceId,
        },
      );
    }

    const acceptsJson = request.headers.get('accept')?.includes('application/json');
    if (acceptsJson) {
      return NextResponse.json({
        checkoutUrl,
        orderId: pendingOrder.id,
        invoiceId: invoice.providerInvoiceId,
      });
    }
    return NextResponse.redirect(checkoutUrl, 303);
  } catch (error) {
    await db
      .from('store_orders')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('id', pendingOrder.id)
      .in('status', ['pending', 'failed']);
    logger.error(
      '[store/cart-checkout] QuickBooks invoice creation failed',
      error instanceof Error ? error : new Error(String(error)),
      { orderId: pendingOrder.id, userId: user.id },
    );
    return NextResponse.json(
      { error: 'Unable to start secure checkout. Please try again.' },
      { status: 500 },
    );
  }
}

