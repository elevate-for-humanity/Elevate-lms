'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CreditCard,
  Loader2,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { useStoreCart } from '@/hooks/useStoreCart';
import { storeSignInHref } from '@/lib/store/sign-in-return.mjs';
import { HVAC_STORE_BUNDLE } from '@/lib/store/hvac-course-product';
import { readCartShippingAddress } from '@/lib/store/shipping-address';
import { addToCart } from '@/lib/store/cart';
import type { StoreProduct } from '@/lib/store/products';
import {
  isIndividualAppCartProduct,
  parseIndividualAppCartProduct,
} from '@/lib/store/resolve-cart-add';
import { INVICTA_PURCHASE_DISCLOSURE, INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';
import { INVICTA_USER_AGREEMENT_URL } from '@/lib/invicta/user-agreement';
import { INVICTA_ADDENDUM_URL } from '@/lib/invicta/addendum';

const shippingReturnKey = 'elevate-store-shipping-return';

interface Props {
  checkoutError?: string | null;
  addParam?: string | null;
  catalogProduct?: StoreProduct | null;
}

export default function StoreCartView({ checkoutError, addParam, catalogProduct }: Props) {
  const router = useRouter();
  const { cart, removeItem, setQuantity, refresh } = useStoreCart();
  const [checkingOut, setCheckingOut] = useState(false);
  const [message, setMessage] = useState<string | null>(checkoutError ?? null);
  const [productPath, setProductPath] = useState<string | null>(null);
  const [needsAddress, setNeedsAddress] = useState(false);
  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountCents: number } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponNote, setCouponNote] = useState<string | null>(null);
  const paymentProvider = 'paypal' as const;
  const [agreementAccepted, setAgreementAccepted] = useState(false);
  const [addendumAccepted, setAddendumAccepted] = useState(false);
  // Invicta items (plan subscriptions and credit packs) are delivered to an
  // account and require the Invicta User Agreement at purchase time; the
  // server re-validates from the product catalog before payment.
  const hasInvictaItems = cart.items.some((item) => item.product.slug.startsWith('invicta-'));
  const [address, setAddress] = useState({ address: '', city: '', state: '', zip_code: '' });
  const showShipping = needsAddress || cart.items.some(item => item.product.digital === false);
  const addedParam = useRef<string | null>(null);
  const checkoutAttempt = useRef<{ cart: string; id: string } | null>(null);

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem(shippingReturnKey);
      if (!stored) return;
      sessionStorage.removeItem(shippingReturnKey);
      const draft = JSON.parse(stored);
      const restored = readCartShippingAddress(draft.address);
      if (restored && draft.expiresAt > Date.now()) {
        setAddress(restored);
        setNeedsAddress(true);
      }
    } catch {
      // A restricted browser can continue by entering the shipping address again.
    }
  }, []);

  useEffect(() => {
    if (!addParam) { addedParam.current = null; return; }
    if (addedParam.current === addParam) return;
    addedParam.current = addParam;
    const product = catalogProduct;
    if (!product) {
      setMessage('This item is unavailable for cart checkout. Visit its store page to review the purchase options.');
      return;
    }
    addToCart(product, 1);
    refresh();
    router.replace('/store/cart', { scroll: false });
  }, [addParam, catalogProduct, refresh, router]);

  // A coupon is priced against the cart it was applied to; any cart change
  // clears it so the buyer re-applies against the current items.
  const cartItemsSignature = cart.items.map((item) => `${item.product.slug}:${item.quantity}`).join('|');
  const appliedForSignature = useRef<string | null>(null);
  useEffect(() => {
    if (appliedCoupon && appliedForSignature.current !== cartItemsSignature) {
      setAppliedCoupon(null);
      setCouponNote('Your cart changed — apply the coupon code again to re-price it.');
    }
  }, [appliedCoupon, cartItemsSignature]);

  const applyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setCouponBusy(true);
    setCouponNote(null);
    try {
      const response = await fetch('/api/store/coupons/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, amount: Math.round(cart.total * 100), context: 'store_cart' }),
      });
      const data = await response.json();
      if (!response.ok || !data.valid) throw new Error(data.error || 'That coupon code could not be applied.');
      appliedForSignature.current = cartItemsSignature;
      setAppliedCoupon({ code: data.coupon.code, discountCents: Number(data.coupon.discount_amount_cents || 0) });
      setCouponNote(`Coupon ${data.coupon.code} applied.`);
      setCouponInput('');
    } catch (error) {
      setAppliedCoupon(null);
      setCouponNote(error instanceof Error ? error.message : 'That coupon code could not be applied.');
    } finally {
      setCouponBusy(false);
    }
  };

  const removeCoupon = () => {
    setAppliedCoupon(null);
    appliedForSignature.current = null;
    setCouponNote(null);
  };

  const checkout = async () => {
    if (!cart.items.length) return;
    if (hasInvictaItems && !agreementAccepted) {
      setMessage('Accept the Invicta User Agreement below to buy Invicta. If we fail it, you don’t pay for it — see the Invicta Refund Policy.');
      return;
    }
    if (hasInvictaItems && !addendumAccepted) {
      setMessage('Accept the Invicta Terms Addendum below to buy Invicta. If we fail it, you don’t pay for it — see the Invicta Refund Policy.');
      return;
    }
    const redirectToLogin = () => {
      window.location.href = storeSignInHref('/store/cart');
    };
    setProductPath(null);
    setCheckingOut(true);
    setMessage(null);
    try {
      const individual = cart.items.find((item) => isIndividualAppCartProduct(item.product.id));
      if (individual) {
        if (cart.items.length !== 1)
          throw new Error('App subscriptions must be checked out separately from store products.');
        const parsed = parseIndividualAppCartProduct(individual.product.id);
        if (!parsed) throw new Error('Invalid app subscription');
        const response = await fetch('/api/apps/upgrade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ appSlug: parsed.appSlug, plan: parsed.planId }),
        });
        if (response.status === 401) {
          redirectToLogin();
          return;
        }
        const data = await response.json();
        if (!response.ok || !data.checkoutUrl)
          throw new Error(data.error || 'Could not start app checkout');
        window.location.href = data.checkoutUrl;
        return;
      }

      const enteredAddress = showShipping && Object.values(address).some(value => value.trim() !== '');
      const shippingAddress = enteredAddress ? readCartShippingAddress(address) : null;
      if ((enteredAddress || needsAddress) && !shippingAddress) throw new Error('Enter a complete shipping address to continue.');
      const items = cart.items.map(({ product, quantity }) => ({ slug: product.slug, quantity }));
      const cartSignature = JSON.stringify({ items: [...items].sort((a, b) => a.slug.localeCompare(b.slug)), shippingAddress, buyerEmail: buyerEmail.trim().toLowerCase(), paymentProvider, couponCode: appliedCoupon?.code ?? null });
      if (checkoutAttempt.current?.cart !== cartSignature)
        checkoutAttempt.current = { cart: cartSignature, id: crypto.randomUUID() };
      const response = await fetch('/api/store/cart-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          items,
          ...(hasInvictaItems ? { agreementAccepted: true, addendumAccepted: true } : {}),
          ...(shippingAddress ? { shippingAddress } : {}),
          ...(buyerName.trim() || buyerEmail.trim()
            ? { buyerName: buyerName.trim(), buyerEmail: buyerEmail.trim() }
            : {}),
          ...(appliedCoupon ? { couponCode: appliedCoupon.code } : {}),
          paymentProvider,
          checkoutAttemptId: checkoutAttempt.current.id,
        }),
      });
      if (response.status === 401) {
        // Guest checkout is available: ask for name + email instead of
        // forcing sign-in. Signed-in buyers never see this.
        setMessage('Check out as a guest: enter your name and email below, or sign in to use your account.');
        return;
      }
      const data = await response.json();
      if (typeof data.productUrl === 'string' && /^\/(store\/|contact\?)/.test(data.productUrl)) setProductPath(data.productUrl);
      if (data.needsShippingAddress) setNeedsAddress(true);
      if (!response.ok || !data.checkoutUrl)
        throw new Error(data.error || 'Could not start secure checkout');
      window.location.href = data.checkoutUrl;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Checkout failed');
    } finally {
      setCheckingOut(false);
    }
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-8 flex items-center gap-4">
        <Link
          href="/store"
          aria-label="Back to store"
          className="rounded-lg p-2 hover:bg-slate-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-black text-slate-950">Shopping Cart</h1>
          <p className="text-sm text-slate-500">
            {cart.itemCount} item{cart.itemCount === 1 ? '' : 's'}
          </p>
        </div>
      </div>
      {message && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {message}
          {productPath && <Link href={productPath} className="ml-2 font-bold underline">View purchase options</Link>}
        </div>
      )}

      {!cart.items.length ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
          <ShoppingCart className="mx-auto h-14 w-14 text-slate-300" />
          <h2 className="mt-4 text-xl font-black">Your cart is empty</h2>
          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <Link
              href="/store"
              className="rounded-xl bg-brand-red-600 px-6 py-3 font-bold text-white"
            >
              Browse Store
            </Link>
            <Link
              href="/store/plans"
              className="rounded-xl border border-slate-300 px-6 py-3 font-bold"
            >
              View Plans
            </Link>
          </div>
        </section>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
          <section className="space-y-4">
            {cart.items.map((item) => (
              <article
                key={item.product.id}
                className="flex gap-4 rounded-2xl border border-slate-200 bg-white p-4"
              >
                <div className="relative h-20 w-20 flex-none overflow-hidden rounded-xl bg-slate-100">
                  <Image
                    src={item.product.image || '/images/pages/store-hero.webp'}
                    alt={item.product.name}
                    fill
                    sizes="80px"
                    className="object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="font-black text-slate-950">{item.product.name}</h2>
                  <p className="mt-1 text-sm capitalize text-slate-500">
                    {item.product.category.replace(/-/g, ' ')}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setQuantity(item.product.id, item.quantity - 1)}
                        disabled={item.quantity <= 1}
                        aria-label="Decrease quantity"
                        className="rounded-lg border p-2 disabled:opacity-40"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="w-8 text-center font-bold">{item.quantity}</span>
                      <button
                        onClick={() => setQuantity(item.product.id, item.quantity + 1)}
                        disabled={item.quantity >= ((isIndividualAppCartProduct(item.product.id) || item.product.id === HVAC_STORE_BUNDLE.id) ? 1 : 10)}
                        aria-label="Increase quantity"
                        className="rounded-lg border p-2"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="flex items-center gap-4">
                      <span className="font-black">
                        $
                        {((item.product.salePrice ?? item.product.price) * item.quantity).toFixed(
                          2,
                        )}
                      </span>
                      <button
                        onClick={() => removeItem(item.product.id)}
                        aria-label={`Remove ${item.product.name}`}
                        className="text-brand-red-600"
                      >
                        <Trash2 className="h-5 w-5" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </section>

          <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-6 lg:sticky lg:top-24">
            <h2 className="text-lg font-black">Order summary</h2>
            <div className="mt-5 flex justify-between text-slate-700">
              <span>Store subtotal</span>
              <span className="font-black text-slate-950">${cart.total.toFixed(2)}</span>
            </div>
            {appliedCoupon && (
              <>
                <div className="mt-2 flex justify-between text-slate-700">
                  <span>Coupon {appliedCoupon.code}</span>
                  <span className="font-black text-emerald-700">−${(appliedCoupon.discountCents / 100).toFixed(2)}</span>
                </div>
                <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-slate-700">
                  <span>Total due</span>
                  <span className="font-black text-slate-950">${Math.max(0, cart.total - appliedCoupon.discountCents / 100).toFixed(2)}</span>
                </div>
              </>
            )}
            <fieldset className="mt-4 grid gap-3">
              <legend className="font-bold">Coupon code</legend>
              {appliedCoupon ? (
                <p className="text-sm text-slate-600">
                  {appliedCoupon.code} is applied.{' '}
                  <button type="button" onClick={removeCoupon} className="font-bold underline">
                    Remove
                  </button>
                </p>
              ) : (
                <div className="flex gap-2">
                  <input
                    value={couponInput}
                    onChange={(event) => setCouponInput(event.target.value)}
                    placeholder="Enter code"
                    aria-label="Coupon code"
                    className="min-w-0 flex-1 rounded border border-slate-300 px-3 py-2 uppercase"
                  />
                  <button
                    type="button"
                    onClick={applyCoupon}
                    disabled={couponBusy || !couponInput.trim()}
                    className="rounded-lg border border-slate-300 px-4 py-2 font-bold disabled:opacity-50"
                  >
                    {couponBusy ? 'Checking…' : 'Apply'}
                  </button>
                </div>
              )}
              {couponNote && <p className="text-sm text-slate-600">{couponNote}</p>}
            </fieldset>
            {showShipping && <fieldset className="mt-4 grid gap-3">
              <legend className="font-bold">Shipping address</legend>
              <p className="text-sm text-slate-600">Enter the delivery address, or leave all fields blank to use the address on your profile.</p>
              {([
                ['address', 'Street address', 'street-address'],
                ['city', 'City', 'address-level2'],
                ['state', 'State or region', 'address-level1'],
                ['zip_code', 'Postal code', 'postal-code'],
              ] as const).map(([key, label, autoComplete]) => <label key={key} className="grid gap-1 text-sm">
                {label}<input value={address[key]} autoComplete={autoComplete}
                  onChange={event => setAddress({ ...address, [key]: event.target.value })}
                  className="rounded border border-slate-300 px-3 py-2" />
              </label>)}
            </fieldset>}
            <p className="mt-3 text-xs leading-5 text-slate-500">
              The server revalidates every item and price before creating your payment session. Shipping
              details are requested for physical products.
            </p>
            <fieldset className="mt-4 grid gap-3">
              <legend className="font-bold">Guest checkout</legend>
              <p className="text-sm text-slate-600">
                No account needed. Enter your name and email for your receipt, or leave blank if you are signed in.
              </p>
              <label className="grid gap-1 text-sm">
                Name
                <input value={buyerName} autoComplete="name" onChange={event => setBuyerName(event.target.value)}
                  className="rounded border border-slate-300 px-3 py-2" />
              </label>
              <label className="grid gap-1 text-sm">
                Email
                <input value={buyerEmail} autoComplete="email" type="email" onChange={event => setBuyerEmail(event.target.value)}
                  className="rounded border border-slate-300 px-3 py-2" />
              </label>
            </fieldset>
            <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">
              <p className="font-bold text-slate-800">Payment options</p>
              <p className="mt-1">
                Store orders are paid in full at checkout with PayPal. No invoices, deposits,
                installments, or BNPL are available.
              </p>
            </div>
            {hasInvictaItems && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3 text-xs leading-5 text-slate-600">
                <p className="font-bold text-slate-800">Invicta purchase terms</p>
                <p className="mt-1">{INVICTA_PURCHASE_DISCLOSURE}</p>
                <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={agreementAccepted}
                    onChange={(event) => setAgreementAccepted(event.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I agree to the{' '}
                    <Link href={INVICTA_USER_AGREEMENT_URL} className="font-semibold underline" target="_blank">
                      Invicta User Agreement
                    </Link>{' '}
                    and the{' '}
                    <Link href={INVICTA_REFUND_POLICY_URL} className="font-semibold underline" target="_blank">
                      Invicta Refund Policy
                    </Link>
                    . Invicta items are delivered to my account, so I must be signed in to
                    check out.
                  </span>
                </label>
                <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={addendumAccepted}
                    onChange={(event) => setAddendumAccepted(event.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I agree to the{' '}
                    <Link href={INVICTA_ADDENDUM_URL} className="font-semibold underline" target="_blank">
                      Invicta Terms Addendum
                    </Link>
                    , which covers the grades of site, credit ceilings and automatic upgrades,
                    business use, and lost work.
                  </span>
                </label>
              </div>
            )}
            <button
              onClick={checkout}
              disabled={checkingOut}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-red-600 py-3.5 font-black text-white hover:bg-brand-red-700 disabled:opacity-60"
            >
              {checkingOut ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <CreditCard className="h-5 w-5" />
              )}
              {checkingOut ? 'Opening secure checkout…' : 'Proceed to Checkout'}
            </button>
            <div className="mt-4 flex items-center justify-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="h-4 w-4" />
              Server-validated checkout
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
