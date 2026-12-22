'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, CreditCard, Loader2, Tag } from 'lucide-react';

interface ProgramPricing {
  program_slug: string;
  program_name: string;
  tuition_cents: number;
  source?: string;
}

interface Props {
  programSlug: string;
  initialPaymentMode?: 'full';
  /** Server-known pricing from the program record (Dec 7, 2026): when
   * provided, the options render immediately instead of sitting on
   * "Loading payment options…" until the client fetch returns; the fetch
   * still runs and refines the figures. */
  initialPricing?: { tuitionCents: number; programName?: string };
}

function fmt(cents: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

export default function PaymentPlanCalculator({
  programSlug,
  initialPricing,
}: Props) {
  const [fetchedPricing, setPricing] = useState<ProgramPricing | null>(
    initialPricing
      ? {
          program_slug: programSlug,
          program_name: initialPricing.programName ?? '',
          tuition_cents: initialPricing.tuitionCents,
          source: 'program-record',
        }
      : null,
  );
  const [loading, setLoading] = useState(!initialPricing);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [confirmed, setConfirmed] = useState<{ slug: string; refresh: number } | null>(null);
  const pricingConfirmed = confirmed?.slug === programSlug && confirmed.refresh === refresh;
  const retryPricing = () => { setConfirmed(null); setError(''); setRefresh(value => value + 1); };
  const [couponCode, setCouponCode] = useState('');
  // A response from a previously rendered program is not pricing for this program.
  const pricing = fetchedPricing?.program_slug === programSlug
    ? fetchedPricing
    : initialPricing
      ? { program_slug: programSlug, program_name: initialPricing.programName ?? '', tuition_cents: initialPricing.tuitionCents }
      : null;
  const [checkoutLoading, setCheckoutLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);

    // With server-known initial pricing the options are already on screen;
    // the fetch refines them in place instead of flashing the spinner.
    if (!initialPricing) setLoading(true);
    setConfirmed(null);
    setError('');
    fetch(`/api/programs/pricing?slug=${encodeURIComponent(programSlug)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.error) {
          throw new Error(data.error || 'Pricing is unavailable for this program.');
        }
        if (data.program_slug !== programSlug || !Number.isSafeInteger(data.tuition_cents) || data.tuition_cents <= 0) {
          throw new Error('Pricing is unavailable for this program.');
        }
        // A static fallback may still be a useful estimate, but it is not
        // a verified current apprenticeship invoice quote.
        if (/apprentice/i.test(programSlug) && data.source !== 'programs') {
          throw new Error('Current tuition could not be confirmed. Please retry pricing.');
        }
        return data as ProgramPricing;
      })
      .then(data => {
        if (active) setPricing(data);
        if (active) setConfirmed({ slug: programSlug, refresh });
      })
      .catch((cause) => {
        if (!active) return;
        setError(
          cause instanceof DOMException && cause.name === 'AbortError'
            ? 'Payment options took too long to load. Please try again.'
            : cause instanceof Error
              ? cause.message
              : 'Payment options are unavailable.',
        );
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [programSlug, refresh]);

  function continueToEnrollment() {
    // Payment integrity: never start enrollment from unconfirmed pricing.
    // The estimate warning above offers Retry pricing until the current
    // tuition is confirmed, so the path forward is always visible.
    if (!pricingConfirmed || !pricing || checkoutLoading) return;
    setCheckoutLoading(true);
    const query = new URLSearchParams({ payment_plan: 'full', payment_method: 'paypal' });
    if (couponCode.trim()) query.set('coupon', couponCode.trim().toUpperCase());
    window.location.href = `/enroll/${encodeURIComponent(programSlug)}?${query.toString()}`;
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-10 text-base text-slate-600">
        <Loader2 className="h-5 w-5 animate-spin" /> Loading payment options…
      </div>
    );
  }

  if (!pricing) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-base text-amber-900">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
        <div>
          <p className="font-bold">Payment options are temporarily unavailable.</p>
          <p className="mt-1 text-sm">{error || 'Contact admissions for current self-pay terms.'}</p>
          <button type="button" className="mt-2 font-semibold underline" onClick={retryPricing}>Retry pricing</button>
        </div>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="bg-slate-950 px-5 py-5 text-white">
        <p className="text-xs font-bold uppercase tracking-widest text-slate-300">Self-pay options</p>
        <p className="mt-1 text-xl font-extrabold">{pricing.program_name}</p>
        <p className="mt-1 text-sm text-slate-300">Published tuition: {fmt(pricing.tuition_cents)}</p>
      </div>

      <div className="space-y-5 p-5 sm:p-6">
        {!pricingConfirmed ? (
          <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            {error ? (
              <>Displayed amounts are estimates. Confirm current tuition before continuing.{' '}
                <button type="button" className="font-semibold underline" onClick={retryPricing}>Retry pricing</button></>
            ) : 'Confirming current tuition before checkout.'}
          </div>
        ) : null}
        <div className="grid gap-3">
          <button
            type="button"
            onClick={continueToEnrollment}
            disabled={!pricingConfirmed || checkoutLoading}
            className="rounded-xl border-2 border-brand-red-600 bg-red-50 p-5 text-left transition-colors disabled:opacity-60"
          >
            <span className="text-xs font-black uppercase tracking-wide text-slate-700">Pay in full</span>
            <span className="mt-2 block text-2xl font-black text-slate-950">{fmt(pricing.tuition_cents)}</span>
            <span className="mt-1 block text-sm text-slate-600">One full payment through PayPal.</span>
          </button>
        </div>

        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
          <label htmlFor={`coupon-${programSlug}`} className="flex items-center gap-2 font-bold text-blue-950">
            <Tag className="h-5 w-5 text-blue-700" /> Coupon or promotion code
          </label>
          <input
            id={`coupon-${programSlug}`}
            value={couponCode}
            onChange={(event) => setCouponCode(event.target.value.toUpperCase())}
            placeholder="Enter coupon code"
            autoComplete="off"
            className="mt-3 block w-full rounded-lg border border-blue-300 bg-white px-3 py-3 font-semibold uppercase tracking-wide text-slate-950 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
        </div>

        <p className="text-sm leading-6 text-slate-600">
          Pay the full tuition through PayPal. Enrollment and access begin only after the payment is confirmed.
        </p>

        {checkoutLoading ? (
          <div className="flex items-center justify-center gap-2 text-sm font-bold text-slate-700" role="status">
            <Loader2 className="h-4 w-4 animate-spin" />
            Opening secure enrollment…
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <CreditCard className="h-4 w-4" />
            Sign in to pay, then complete the Full Enrollment Application. No separate invoice request is needed.
          </div>
        )}

        {error ? (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </div>
        ) : null}
      </div>
    </div>
  );
}
