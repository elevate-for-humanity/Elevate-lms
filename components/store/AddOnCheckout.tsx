'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Shield, Loader2, AlertCircle, CreditCard } from 'lucide-react';

interface AddOnCheckoutProps {
  productId: string;
  productName: string;
  productImage: string;
  backHref: string;
  oneTimePrice: number;
  monthlyPrice: number;
  monthlyCount: number;
  accentColor: string;
  features: string[];
}

function CheckoutForm({
  productId,
  productName,
  backHref,
  oneTimePrice,
  accentColor,
  features,
}: AddOnCheckoutProps) {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const checkoutAttemptId = useRef<string | null>(null);

  async function handleCheckout() {
    if (!email || !email.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      checkoutAttemptId.current ||= crypto.randomUUID();
      const res = await fetch('/api/store/cart-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          checkoutAttemptId: checkoutAttemptId.current,
          buyerEmail: email,
          buyerName: email.split('@')[0] || 'Customer',
          paymentProvider: 'paypal',
          items: [{ slug: productId, quantity: 1 }],
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Checkout failed. Please try again.');
        return;
      }
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      } else {
        setError('Unable to create checkout session. Please contact support.');
      }
    } catch {
      setError('Network error. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  const btnBg = `bg-${accentColor}-600`;
  const btnHover = `hover:bg-${accentColor}-700`;

  return (
    <div className="min-h-screen bg-white">
      <div className="bg-white border-b">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <Link href={backHref} className="text-sm text-slate-700 hover:text-slate-900">
            ← Back to {productName}
          </Link>
          <div className="flex items-center gap-2 text-sm text-slate-700">
            <Shield className="w-4 h-4" />
            Secure checkout
          </div>
        </div>
      </div>
      <div className="max-w-4xl mx-auto px-4 py-10 grid md:grid-cols-2 gap-8">
        <div>
          <h1 className="text-3xl font-black text-slate-900">{productName}</h1>
          <p className="mt-3 text-slate-600">One full payment at checkout. No invoices, deposits, installments, or BNPL.</p>
          <ul className="mt-6 space-y-2 text-sm text-slate-700">
            {features.map((feature) => (
              <li key={feature}>• {feature}</li>
            ))}
          </ul>
          <div className="mt-6 text-2xl font-black text-slate-900">${oneTimePrice.toLocaleString('en-US')}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 p-6">
          <label className="block text-sm font-semibold text-slate-900" htmlFor="addon-email">
            Email
          </label>
          <input
            id="addon-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2"
            placeholder="you@example.com"
          />
          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleCheckout()}
            disabled={loading}
            className={`mt-5 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 font-bold text-white ${btnBg} ${btnHover} disabled:opacity-60`}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
            Pay full amount now
            <ArrowRight className="h-4 w-4" />
          </button>
          <p className="mt-3 text-xs text-slate-500">You will be redirected to PayPal to complete the full payment.</p>
        </div>
      </div>
    </div>
  );
}

export default function AddOnCheckout(props: AddOnCheckoutProps) {
  return <CheckoutForm {...props} />;
}
