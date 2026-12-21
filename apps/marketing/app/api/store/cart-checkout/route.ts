import { HVAC_STORE_BUNDLE } from '@/lib/store/hvac-course-product';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { catalogUnitPriceCents, hasCartStock, isPurchasableCartProduct, requiresCartShipping } from '@/lib/store/cart-product';
import { quickBooksPaymentHref } from '@/lib/store/customer-billing';
import { dedicatedPurchasePath } from '@/lib/store/assisted-purchase';
import { readCartShippingAddress } from '@/lib/store/shipping-address';
import { checkoutSnapshotsMatch } from '@/lib/store/checkout-snapshot.mjs';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { randomUUID } from 'node:crypto';
import { hydrateProcessEnv } from '@/lib/secrets';
import { getQuickBooksWebhookVerifier } from '@/lib/billing/quickbooks-webhook';
import { createPayPalStoreOrder, isPayPalDecline } from '@/lib/store/paypal-checkout';
import { getPublicOrigin } from '@/lib/routing/public-origin';

const STORE_ORIGIN = 'https://store.elevateforhumanity.org';
import { recordStoreOrderFailure } from '@/lib/store/finalize-paypal-store-order';
import { applyRateLimit } from '@/lib/api/withRateLimit';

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
  recurring_interval?: string | null;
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
  const user = verifiedSession.user?.id && verifiedSession.user.email ? verifiedSession.user : null;

  const requestBody = await request.json().catch(() => ({}));
  // Guest checkout: name + email, no account required (same buyer pattern as
  // implementation-checkout). Signed-in buyers keep the account path.
  const guestName = typeof requestBody?.buyerName === 'string' ? requestBody.buyerName.trim() : '';
  const guestEmail =
    typeof requestBody?.buyerEmail === 'string' ? requestBody.buyerEmail.trim().toLowerCase() : '';
  const hasGuestIdentity = Boolean(guestName || guestEmail);
  const guestValid =
    guestName.length >= 1 && guestName.length <= 160 && guestEmail.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail);
  if (!user && !hasGuestIdentity) {
    return NextResponse.json(
      { error: 'Authentication required', guestCheckoutAvailable: true, message: 'Sign in, or check out as a guest with your name and email.' },
      { status: 401 },
    );
  }
  if (!user && !guestValid) {
    return NextResponse.json({ error: 'Name and a valid email are required for guest checkout.' }, { status: 400 });
  }
  if (!user) {
    const limited = await applyRateLimit(request, 'payment');
    if (limited) return limited;
    if (!Object.prototype.hasOwnProperty.call(requestBody, 'items')) {
      return NextResponse.json({ error: 'Guest checkout requires the items in your cart.' }, { status: 400 });
    }
  }
  const paymentProvider = requestBody?.paymentProvider === 'paypal' ? 'paypal' : 'quickbooks';
  if (requestBody?.paymentProvider !== undefined && !['quickbooks', 'paypal'].includes(requestBody.paymentProvider)) {
    return NextResponse.json({ error: 'Choose QuickBooks or PayPal to pay.' }, { status: 400 });
  }
  const buyerName = user ? null : guestName;
  const buyerEmail = user?.email || guestEmail;

  let db;
  try {
    db = await requireAdminClient();
  } catch {
    return NextResponse.json(
      { error: 'Checkout service is temporarily unavailable.' },
      { status: 503 },
    );
  }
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
        'id, slug, name, description, price, price_cents, currency, type, billing_type, recurring_interval, requires_approval, is_active, requires_shipping, track_inventory, inventory_quantity',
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
          id, slug, name, description, price, price_cents, currency, type, billing_type, recurring_interval, requires_approval,
          is_active, requires_shipping, track_inventory, inventory_quantity
        )`,
      )
      .eq('user_id', user?.id)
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
    if (!product?.id || !isPurchasableCartProduct(product)) {
      return NextResponse.json(
        { error: 'One or more products are unavailable for checkout.' },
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
      billing_type: item.billing_type,
      recurring_interval: item.recurring_interval ?? null,
      requires_shipping: requiresCartShipping(item),
      track_inventory: Boolean(item.track_inventory),
    };
  });
  const totalCents = snapshot.reduce((sum, item) => sum + item.unit_price_cents * item.quantity, 0);

  const priorOrder = await db
    .from('store_orders')
    .select('id,user_id,guest_email,total_cents,items,status,shipping_address,billing_provider,provider_invoice_id,provider_session_id,confirmation_token')
    .eq('checkout_attempt_id', checkoutAttemptId)
    .maybeSingle();
  if (priorOrder.error)
    return NextResponse.json({ error: 'Unable to verify this checkout attempt.' }, { status: 500 });
  const priorBelongsToBuyer = priorOrder.data && (user
    ? priorOrder.data.user_id === user.id
    : !priorOrder.data.user_id && priorOrder.data.guest_email?.toLowerCase() === guestEmail);
  if (
    priorOrder.data &&
    (!priorBelongsToBuyer || Number(priorOrder.data.total_cents) !== totalCents ||
      !checkoutSnapshotsMatch(priorOrder.data.items, snapshot))
  )
    return NextResponse.json(
      { error: 'This checkout attempt belongs to a different cart.' },
      { status: 409 },
    );
  if (priorOrder.data?.status && !['pending', 'failed'].includes(priorOrder.data.status)) {
    return NextResponse.json({ error: 'This order is no longer awaiting checkout. Review it in My purchases.' }, { status: 409 });
  }
  // Switching rails while a payment session is still open could collect
  // twice. A failed/declined attempt may switch; an open one may not.
  if (
    priorOrder.data?.status === 'pending' && priorOrder.data.billing_provider &&
    priorOrder.data.billing_provider !== paymentProvider &&
    (priorOrder.data.provider_invoice_id || priorOrder.data.provider_session_id)
  )
    return NextResponse.json(
      { error: 'A payment session is already open for this order. Finish or abandon it before choosing another payment method.' },
      { status: 409 },
    );
  const profileResult = user
    ? await db.from('profiles').select('full_name,address,city,state,zip_code').eq('id', user.id).maybeSingle()
    : { data: null, error: null };
  const profile = profileResult.data;
  const profileError = profileResult.error;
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

  const confirmationToken = priorOrder.data?.confirmation_token || randomUUID();
  const orderResult = priorOrder.data
    ? { data: { id: priorOrder.data.id }, error: null }
    : await db
        .from('store_orders')
        .insert({
          user_id: user?.id ?? null,
          guest_name: buyerName,
          guest_email: user ? null : guestEmail,
          confirmation_token: confirmationToken,
          billing_provider: paymentProvider,
          status: 'pending',
          total_cents: totalCents,
          items: snapshot,
          ...(shippingAddress ? { shipping_address: shippingAddress } : {}),
          checkout_attempt_id: checkoutAttemptId,
          notes: 'Server cart snapshot created before payment session',
        })
        .select('id')
        .single();
  const { data: pendingOrder, error: orderError } = orderResult;
  if (priorOrder.data)
    await db
      .from('store_orders')
      .update({
        status: 'pending',
        billing_provider: paymentProvider,
        confirmation_token: confirmationToken,
        payment_failure_reason: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', priorOrder.data.id)
      .in('status', ['pending', 'failed']);

  if (orderError || !pendingOrder?.id) {
    logger.error('[store/cart-checkout] pending order insert failed', orderError ?? undefined, {
      userId: user?.id ?? null,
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
  // Provider return/cancel URLs and the buyer-facing confirmation URL must
  // be built from the public origin, never request.nextUrl.origin: behind
  // the proxy hop that is the container's internal bind origin
  // (https://0.0.0.0:3000), which stranded buyers on PayPal cancel.
  const publicOrigin = getPublicOrigin(request, STORE_ORIGIN);
  const confirmationUrl =
    `${publicOrigin}/store/checkout/confirmation?order_id=${encodeURIComponent(pendingOrder.id)}` +
    `&token=${encodeURIComponent(confirmationToken)}`;

  try {
    if (paymentProvider === 'paypal') {
      // PayPal never depends on the QuickBooks webhook verifier.
      const paypal = await createPayPalStoreOrder({
        storeOrderId: pendingOrder.id,
        totalCents,
        lines: lineItems.map((line) => ({
          name: line.name,
          quantity: line.quantity,
          unitAmountCents: line.unitAmountCents,
        })),
        returnUrl: `${confirmationUrl}&paypal=return`,
        cancelUrl: `${publicOrigin}/store/cart?error=payment-cancelled`,
      });
      const { error: sessionUpdateError } = await db
        .from('store_orders')
        .update({
          billing_provider: 'paypal',
          provider_session_id: paypal.paypalOrderId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', pendingOrder.id)
        .eq('status', 'pending');
      if (sessionUpdateError) throw new Error('PayPal session could not be recorded on the order.');
      const acceptsJson = request.headers.get('accept')?.includes('application/json');
      if (acceptsJson) {
        return NextResponse.json({
          checkoutUrl: paypal.approveUrl,
          orderId: pendingOrder.id,
          provider: 'paypal',
          confirmationUrl,
        });
      }
      return NextResponse.redirect(paypal.approveUrl, 303);
    }

    // QuickBooks gate, honestly: without the webhook verifier token a paid
    // invoice can never be confirmed or fulfilled, so do not collect money
    // into that hole. The order is recorded failed with the reason and the
    // same attempt retries cleanly the moment the token lands. PayPal above
    // is unaffected.
    await hydrateProcessEnv();
    if (!getQuickBooksWebhookVerifier()) {
      await recordStoreOrderFailure(
        db,
        pendingOrder.id,
        'quickbooks',
        'QuickBooks payment confirmation is not configured yet (webhook verifier missing).',
      );
      return NextResponse.json(
        {
          error:
            'Card and bank checkout is temporarily unavailable while payment confirmation is verified. ' +
            'You can pay with PayPal instead, or try again shortly. No charge was made.',
          code: 'quickbooks_confirmation_unavailable',
          orderId: pendingOrder.id,
          confirmationUrl,
          retryable: true,
        },
        { status: 503 },
      );
    }

    const invoice = await createQuickBooksBillingProvider(db).createManualInvoice({
      idempotencyKey: `store-order:${pendingOrder.id}`,
      customer: {
        externalKey: user ? `user:${user.id}` : `guest:${guestEmail}`,
        displayName: profile?.full_name || buyerName || buyerEmail,
        email: buyerEmail,
      },
      lines: lineItems,
      dueDate: new Date().toISOString().slice(0, 10),
      memo: `Elevate store order ${pendingOrder.id}`,
      fulfillment: {
        type: 'store_order',
        payload: {
          store_order_id: pendingOrder.id,
          user_id: user?.id ?? null,
          guest_email: user ? null : guestEmail,
          guest_name: buyerName,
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
        provider: 'quickbooks',
        confirmationUrl,
      });
    }
    return NextResponse.redirect(checkoutUrl, 303);
  } catch (error) {
    const declined = paymentProvider === 'paypal' && isPayPalDecline(error);
    await recordStoreOrderFailure(
      db,
      pendingOrder.id,
      paymentProvider,
      error instanceof Error ? error.message : 'Checkout session creation failed.',
    );
    logger.error(
      '[store/cart-checkout] payment session creation failed',
      error instanceof Error ? error : new Error(String(error)),
      { orderId: pendingOrder.id, userId: user?.id ?? null, provider: paymentProvider },
    );
    return NextResponse.json(
      {
        error: declined
          ? 'Your payment was declined. No charge was completed and nothing was fulfilled. Try again or use another payment method.'
          : 'Unable to start secure checkout. No charge was made. Please try again.',
        orderId: pendingOrder.id,
        confirmationUrl,
        retryable: true,
      },
      { status: declined ? 402 : 500 },
    );
  }
}
