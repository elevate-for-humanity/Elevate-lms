import { isInvictaPlayRequest } from '@/lib/invicta/play-distribution';
import { HVAC_STORE_BUNDLE } from '@/lib/store/hvac-course-product';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { catalogUnitPriceCents, hasCartStock, isPurchasableCartProduct, requiresCartShipping } from '@/lib/store/cart-product';
import { dedicatedPurchasePath } from '@/lib/store/assisted-purchase';
import { readCartShippingAddress } from '@/lib/store/shipping-address';
import { checkoutSnapshotsMatch } from '@/lib/store/checkout-snapshot.mjs';
import { assertFullPaymentOnly, FullPaymentRequiredError } from '@/lib/billing/full-payment-checkout';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { randomUUID } from 'node:crypto';
import { createPayPalStoreOrder, isPayPalDecline } from '@/lib/store/paypal-checkout';
import { getPublicOrigin } from '@/lib/routing/public-origin';

const STORE_ORIGIN = 'https://store.elevateforhumanity.org';
import { recordStoreOrderFailure } from '@/lib/store/finalize-paypal-store-order';
import { validateStorePromoCode, type StorePromoCode } from '@/lib/store/promo-codes';
import { finalizeCouponStoreOrder } from '@/lib/store/finalize-coupon-store-order';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { enforceInvictaCartAgreement } from '@/lib/invicta/checkout-gate';
import {
  getInvictaAutopayDeal,
  isWorkCreditPackProduct,
  sumWorkPackAutopayDiscountCents,
  workPackAutopayUnitPriceCents,
} from '@/lib/invicta/work-packs';
import { invictaAddendumReference, invictaAgreementReference } from '@/lib/invicta/agreement';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';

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
  metadata?: Record<string, unknown> | null;
};

type CartRow = {
  id: string;
  quantity: number;
  updated_at?: string | null;
  product: CartProduct | null;
};

export async function POST(request: NextRequest) {
  if(isInvictaPlayRequest(request.headers))return NextResponse.json({error:'Purchases and trial activation are unavailable in the Android app.'},{status:403});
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
  try {
    assertFullPaymentOnly(requestBody);
  } catch (error) {
    if (error instanceof FullPaymentRequiredError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  if (requestBody?.paymentProvider === 'quickbooks') {
    return NextResponse.json(
      { error: 'QuickBooks invoice checkout is disabled. Pay the full amount immediately with PayPal.' },
      { status: 400 },
    );
  }
  const paymentProvider = 'paypal';
  if (requestBody?.paymentProvider !== undefined && requestBody.paymentProvider !== 'paypal') {
    return NextResponse.json({ error: 'Choose PayPal to pay the full amount now.' }, { status: 400 });
  }
  const couponCode =
    typeof requestBody?.couponCode === 'string' ? requestBody.couponCode.trim().toUpperCase() : '';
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
  // shipping and product IDs are reloaded here before creating a payment session.
  let cart: CartRow[];

  // Public product pages use the browser cart so buyers can shop before signing
  // in. Its explicit contents take precedence over an older saved cart. Resolve
  // every item against the canonical product rows before creating an invoice.
  if (hasBrowserCart) {
    const requestedSlugs = [...new Set(requestedItems.map((item: { slug: string }) => item.slug))];
    const { data: resolvedProducts, error: productError } = await db
      .from('products')
      .select(
        'id, slug, name, description, price, price_cents, currency, type, billing_type, recurring_interval, requires_approval, is_active, requires_shipping, track_inventory, inventory_quantity, metadata',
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
          is_active, requires_shipping, track_inventory, inventory_quantity, metadata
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

  // Invicta items (plans and credit packs) are delivered to an account
  // wallet/subscription and require a recorded Invicta User Agreement
  // acceptance AND a recorded Invicta Terms Addendum acceptance before
  // any payment session exists. Carts without Invicta items pass
  // through untouched.
  const invictaGate = await enforceInvictaCartAgreement(db, {
    user: user ? { id: user.id, email: user.email } : null,
    products: cart.map((row) => row.product ?? {}),
    agreementAccepted: requestBody?.agreementAccepted,
    addendumAccepted: requestBody?.addendumAccepted,
    signerName: typeof requestBody?.signerName === 'string' ? requestBody.signerName : null,
    headers: request.headers,
  });
  if (!invictaGate.ok) {
    return NextResponse.json(
      {
        error: invictaGate.error,
        ...(invictaGate.status === 400
          ? {
              ...invictaAgreementReference(),
              ...invictaAddendumReference(),
              refundPolicyUrl: INVICTA_REFUND_POLICY_URL,
            }
          : {}),
      },
      { status: invictaGate.status },
    );
  }

  // The autopay deal on work-credit packs (owner ruling, Dec 28,
  // 2026): a customer with automatic drafts on buys work packs at
  // half the premium price. The deal state is read server-side from
  // the customer's own billing records and fails closed to the
  // standard price; guests never qualify (Invicta items already
  // require an account). The discount itself is computed below,
  // beside the promo-code validation, and recorded on the order like
  // any other discount — while the per-item deal price is written
  // into the snapshot, so the order states openly what the deal gave.
  const autopayDeal = user?.id
    ? await getInvictaAutopayDeal(db, user.id)
    : { active: false, via: null };
  const autopayDiscountCents = sumWorkPackAutopayDiscountCents(
    cart.map(({ product, quantity }) => {
      const item = product as CartProduct;
      return {
        unitPriceCents: catalogUnitPriceCents(item) ?? 0,
        autopayUnitPriceCents: workPackAutopayUnitPriceCents(item),
        quantity,
      };
    }),
    autopayDeal.active,
  );

  const requiresShipping = cart.some(row => row.product && requiresCartShipping(row.product));

  const snapshot = cart.map(({ id, updated_at, product, quantity }) => {
    const item = product as CartProduct;
    const autopayUnitPriceCents = workPackAutopayUnitPriceCents(item);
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
      ...(isWorkCreditPackProduct(item)
        ? {
            purse: 'work',
            ...(autopayUnitPriceCents != null
              ? { autopay_unit_price_cents: autopayUnitPriceCents }
              : {}),
            ...(autopayDeal.active && autopayUnitPriceCents != null
              ? { autopay_deal_applied: true }
              : {}),
          }
        : {}),
    };
  });
  const grossTotalCents = snapshot.reduce((sum, item) => sum + item.unit_price_cents * item.quantity, 0);

  // Promo codes (promo_codes) are validated server-side against the
  // server-computed cart total — never against a client-supplied amount.
  // A code covering the full amount settles on the coupon rail with no
  // payment provider involved; a partial code discounts the PayPal total.
  let appliedPromo: StorePromoCode | null = null;
  let discountCents = 0;
  if (couponCode) {
    const promoResult = await validateStorePromoCode(db, couponCode, grossTotalCents);
    if (!promoResult.valid) {
      return NextResponse.json({ error: promoResult.error }, { status: 400 });
    }
    appliedPromo = promoResult.promo ?? null;
    discountCents = promoResult.discountCents ?? 0;
  }
  // The autopay deal adds to a promo discount only up to the cart
  // total — a checkout can settle free on the coupon rail, never
  // negative.
  discountCents = Math.min(grossTotalCents, discountCents + autopayDiscountCents);
  const totalCents = grossTotalCents - discountCents;
  const orderProvider = totalCents === 0 && discountCents > 0 ? 'coupon' : paymentProvider;

  const priorOrder = await db
    .from('store_orders')
    .select('id,user_id,guest_email,total_cents,discount_cents,coupon_code,items,status,shipping_address,billing_provider,provider_invoice_id,provider_session_id,confirmation_token')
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
      Number(priorOrder.data.discount_cents || 0) !== discountCents ||
      (priorOrder.data.coupon_code || null) !== (appliedPromo?.code ?? null) ||
      !checkoutSnapshotsMatch(priorOrder.data.items, snapshot))
  )
    return NextResponse.json(
      { error: 'This checkout attempt belongs to a different cart.' },
      { status: 409 },
    );
  if (priorOrder.data?.status === 'paid' && priorOrder.data.billing_provider === 'coupon') {
    // A coupon-settled order retried with the same attempt: re-run the
    // idempotent settlement so a grant failure on the first pass heals,
    // then send the buyer to the confirmation page.
    const healed = await finalizeCouponStoreOrder(db, { orderId: priorOrder.data.id });
    if (!healed.success) {
      return NextResponse.json(
        { error: healed.error || 'Your order is settled but access could not be granted yet.', orderId: priorOrder.data.id, retryable: true },
        { status: 500 },
      );
    }
    const healedOrigin = getPublicOrigin(request, STORE_ORIGIN);
    const healedConfirmationUrl =
      `${healedOrigin}/store/checkout/confirmation?order_id=${encodeURIComponent(priorOrder.data.id)}` +
      `&ct=${encodeURIComponent(priorOrder.data.confirmation_token)}`;
    return NextResponse.json({
      checkoutUrl: healedConfirmationUrl,
      orderId: priorOrder.data.id,
      provider: 'coupon',
      confirmationUrl: healedConfirmationUrl,
      totalCents: 0,
      discountCents,
      couponCode: appliedPromo?.code ?? priorOrder.data.coupon_code,
    });
  }
  if (priorOrder.data?.status && !['pending', 'failed'].includes(priorOrder.data.status)) {
    return NextResponse.json({ error: 'This order is no longer awaiting checkout. Review it in My purchases.' }, { status: 409 });
  }
  // Switching rails while a payment session is still open could collect
  // twice. A failed/declined attempt may switch; an open one may not.
  if (
    priorOrder.data?.status === 'pending' && priorOrder.data.billing_provider &&
    priorOrder.data.billing_provider !== orderProvider &&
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
          billing_provider: orderProvider,
          status: 'pending',
          total_cents: totalCents,
          discount_cents: discountCents,
          coupon_code: appliedPromo?.code ?? null,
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
        billing_provider: orderProvider,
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
    `&ct=${encodeURIComponent(confirmationToken)}`;

  if (orderProvider === 'coupon') {
    // The promo code covered the full amount: settle now on the coupon
    // rail. No payment session exists and no money moves.
    const settled = await finalizeCouponStoreOrder(db, { orderId: pendingOrder.id });
    if (!settled.success) {
      logger.error(
        '[store/cart-checkout] coupon settlement failed',
        new Error(settled.error || 'Coupon settlement failed.'),
        { orderId: pendingOrder.id, userId: user?.id ?? null },
      );
      return NextResponse.json(
        {
          error: settled.error || 'Your coupon order could not be completed. No charge was made. Please try again.',
          orderId: pendingOrder.id,
          confirmationUrl,
          retryable: true,
        },
        { status: 500 },
      );
    }
    const acceptsJson = request.headers.get('accept')?.includes('application/json');
    if (acceptsJson) {
      return NextResponse.json({
        checkoutUrl: confirmationUrl,
        orderId: pendingOrder.id,
        provider: 'coupon',
        confirmationUrl,
        totalCents: 0,
        discountCents,
        couponCode: appliedPromo?.code ?? null,
        ...(autopayDiscountCents > 0
          ? { autopayDiscountCents, autopayDealApplied: true }
          : {}),
      });
    }
    return NextResponse.redirect(confirmationUrl, 303);
  }

  try {
    if (paymentProvider === 'paypal') {
      // PayPal never depends on the QuickBooks webhook verifier.
      const paypal = await createPayPalStoreOrder({
        storeOrderId: pendingOrder.id,
        totalCents,
        ...(discountCents > 0 ? { itemTotalCents: grossTotalCents, discountCents } : {}),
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
          totalCents,
          discountCents,
          couponCode: appliedPromo?.code ?? null,
          ...(autopayDiscountCents > 0
            ? { autopayDiscountCents, autopayDealApplied: true }
            : {}),
          ...(invictaGate.hasInvictaItems
            ? {
                ...invictaAgreementReference(),
                ...invictaAddendumReference(),
                refundPolicyUrl: INVICTA_REFUND_POLICY_URL,
              }
            : {}),
        });
      }
      return NextResponse.redirect(paypal.approveUrl, 303);
    }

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
