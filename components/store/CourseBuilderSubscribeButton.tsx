'use client';

import { useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { storeSignInHref } from '@/lib/store/sign-in-return.mjs';
import { COURSE_BUILDER_MONTHLY_PRICE } from '@/lib/course-builder/offer';

/**
 * Starts the standalone Course Builder checkout. The button only hands the
 * buyer to the PayPal full-payment approval page the API confirms; it never
 * claims the subscription is active — the workspace is delivered after the
 * payment is verified through the billing fulfillment path.
 */
export function CourseBuilderSubscribeButton() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const subscribe = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/apps/course-builder/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: 'starter' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          window.location.href = storeSignInHref('/store/course-builder');
          return;
        }
        throw new Error(data.error || 'Checkout failed');
      }
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      throw new Error('No checkout URL returned');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start checkout');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <button
        type="button"
        onClick={subscribe}
        disabled={loading}
        className="inline-flex items-center gap-2 rounded-xl bg-brand-blue-700 px-5 py-3 font-bold text-white hover:bg-brand-blue-800 disabled:opacity-60"
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <ArrowRight className="h-4 w-4" />
        )}
        {loading
          ? 'Opening secure checkout…'
          : `Start the $${COURSE_BUILDER_MONTHLY_PRICE} plan`}
      </button>
      {error ? (
        <p className="mt-3 text-sm font-semibold text-brand-red-700" role="alert">
          {error} Checkout is not complete — you have not been charged.
        </p>
      ) : null}
    </div>
  );
}
