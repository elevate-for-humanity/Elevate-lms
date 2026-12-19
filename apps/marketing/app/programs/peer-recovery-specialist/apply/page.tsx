'use client';
export const dynamic = 'force-dynamic';

import { useState } from 'react';
import { fundingOptionsForProgram } from '@/lib/programs/funding-options';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle, CreditCard, Loader2 } from 'lucide-react';
import { BNPL_PROVIDER_SUMMARY } from '@/lib/bnpl-config';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getStaticProgram } from '@/data/programs/index';
import { getInitialProgramInvoiceCents } from '@/lib/programs/deposit-policy';

type FundingType = 'self_pay' | 'employer' | 'unsure';
const PROGRAM_SLUG = 'peer-recovery-specialist';

// Price and deposit come from the same sources the canonical application
// route enforces — the static program catalog and the deposit policy —
// never from numbers typed into this page. (The page previously promised
// a 35% / $1,750 deposit while the canonical policy charges 25% / $1,250.)
const TUITION_CENTS = Math.round(
  Number(String(getStaticProgram(PROGRAM_SLUG)?.selfPayCost ?? '').replace(/[^0-9.]/g, '')) * 100,
);
const DEPOSIT_CENTS = getInitialProgramInvoiceCents(PROGRAM_SLUG, TUITION_CENTS);
const usd = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(cents / 100);

const FUNDING_OPTIONS: { value: FundingType; label: string; desc: string; badge?: string }[] = [
  {
    value: 'employer',
    label: 'Employer sponsorship',
    desc: 'Ask Admissions to verify a sponsorship offered by your employer.',
  },
  {
    value: 'self_pay',
    label: 'Self-Pay',
    desc: `Pay out of pocket. Full payment (${usd(TUITION_CENTS)}) or a ${usd(DEPOSIT_CENTS)} deposit + payment plan.`,
  },
  {
    value: 'unsure',
    label: 'Not Sure',
    desc: "We'll help you find the right funding option during your intake call.",
  },
];

export default function PeerRecoveryApplyPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fundingType, setFundingType] = useState<FundingType>('unsure');
  const [paymentPlan, setPaymentPlan] = useState<'full' | 'deposit'>('deposit');
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    city: '',
    zip: '',
    contactPreference: 'phone',
  });

  // No auth guard: this is a public application page and the canonical
  // /api/applications route is public. The previous guard bounced every
  // logged-out prospective student to /login before they could apply,
  // with no explanation that an account was needed first.

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          email: form.email,
          phone: form.phone,
          city: form.city,
          zip: form.zip,
          program: PROGRAM_SLUG,
          programSlug: PROGRAM_SLUG,
          programName: 'Peer Recovery Specialist',
          fundingType,
          contactPreference: form.contactPreference,
          source: 'program-page',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Submission failed.');
        return;
      }

      // Self-pay applications continue to the canonical billing flow.
      if (fundingType === 'self_pay') {
        const refParam = encodeURIComponent(data.referenceNumber || data.id || '');
        router.push(`/programs/peer-recovery-specialist/confirm?ref=${refParam}&paymentPlan=${paymentPlan}`);
        return;
      }

      router.push(
        `/apply/confirmation?program=peer-recovery-specialist&ref=${encodeURIComponent(data.referenceNumber || data.id || '')}`,
      );
    } catch {
      setError(`Unexpected error. Please call ${PLATFORM_DEFAULTS.mainPhone}.`);
    } finally {
      setLoading(false);
    }
  }

  const field =
    'w-full rounded-xl border border-slate-300 px-4 py-3 text-sm focus:border-slate-500 focus:outline-none';

  return (
    <main className="min-h-screen bg-white text-slate-900">
      <div className="mx-auto max-w-2xl px-6 py-12">
        <Link
          href="/programs/peer-recovery-specialist"
          className="inline-flex items-center gap-2 text-sm text-black hover:text-slate-900 mb-8"
        >
          ← Back to program
        </Link>
        <h1 className="text-3xl font-bold">Apply — Peer Recovery Specialist</h1>
        <p className="mt-2 text-black">
          Choose how you plan to pay for this eight-week program, or ask Admissions for guidance.
        </p>

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-8 space-y-6">
          {/* Personal info */}
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-medium">First name *</label>
                <input
                  required
                  className={field}
                  value={form.firstName}
                  onChange={(e) => set('firstName', e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">Last name *</label>
                <input
                  required
                  className={field}
                  value={form.lastName}
                  onChange={(e) => set('lastName', e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">Email *</label>
              <input
                required
                type="email"
                className={field}
                value={form.email}
                onChange={(e) => set('email', e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">Phone *</label>
              <input
                required
                type="tel"
                className={field}
                value={form.phone}
                onChange={(e) => set('phone', e.target.value)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-medium">City *</label>
                <input
                  required
                  className={field}
                  value={form.city}
                  onChange={(e) => set('city', e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">ZIP *</label>
                <input
                  required
                  className={field}
                  value={form.zip}
                  onChange={(e) => set('zip', e.target.value)}
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium">Preferred contact</label>
              <select
                className={field}
                value={form.contactPreference}
                onChange={(e) => set('contactPreference', e.target.value)}
              >
                <option value="phone">Phone</option>
                <option value="email">Email</option>
                <option value="text">Text</option>
              </select>
            </div>
          </div>

          {/* Funding type */}
          <div>
            <p className="text-sm font-semibold text-slate-900 mb-3">
              How will you fund your training? *
            </p>
            <div className="space-y-2">
              {fundingOptionsForProgram(PROGRAM_SLUG, FUNDING_OPTIONS).map((opt) => (
                <label
                  key={opt.value}
                  className={`flex items-start gap-3 rounded-xl border p-4 cursor-pointer transition-colors ${
                    fundingType === opt.value
                      ? 'border-slate-900 bg-slate-50'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="fundingType"
                    value={opt.value}
                    checked={fundingType === opt.value}
                    onChange={() => setFundingType(opt.value)}
                    className="mt-0.5 accent-slate-900"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900">{opt.label}</span>
                      {opt.badge && (
                        <span className="text-xs font-bold text-brand-green-700 bg-brand-green-100 px-2 py-0.5 rounded-full">
                          {opt.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">{opt.desc}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Self-pay plan selector */}
          {fundingType === 'self_pay' && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-3">
              <div className="flex items-center gap-2 mb-1">
                <CreditCard className="w-4 h-4 text-slate-600" />
                <p className="text-sm font-semibold text-slate-900">Choose your payment option</p>
              </div>
              <label
                className={`flex items-start gap-3 rounded-xl border p-4 cursor-pointer transition-colors bg-white ${paymentPlan === 'deposit' ? 'border-slate-900' : 'border-slate-200 hover:border-slate-300'}`}
              >
                <input
                  type="radio"
                  name="paymentPlan"
                  value="deposit"
                  checked={paymentPlan === 'deposit'}
                  onChange={() => setPaymentPlan('deposit')}
                  className="mt-0.5 accent-slate-900"
                />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Deposit + Payment Plan</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {usd(DEPOSIT_CENTS)} today, then a payment plan for the remaining{' '}
                    {usd(TUITION_CENTS - DEPOSIT_CENTS)} set up at enrollment. Total:{' '}
                    {usd(TUITION_CENTS)}.
                  </p>
                  <p className="text-xs text-brand-green-700 font-medium mt-1">
                    BNPL eligible — {BNPL_PROVIDER_SUMMARY} available on deposit
                  </p>
                </div>
              </label>
              <label
                className={`flex items-start gap-3 rounded-xl border p-4 cursor-pointer transition-colors bg-white ${paymentPlan === 'full' ? 'border-slate-900' : 'border-slate-200 hover:border-slate-300'}`}
              >
                <input
                  type="radio"
                  name="paymentPlan"
                  value="full"
                  checked={paymentPlan === 'full'}
                  onChange={() => setPaymentPlan('full')}
                  className="mt-0.5 accent-slate-900"
                />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Pay in Full</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {usd(TUITION_CENTS)} one-time payment. Card, bank transfer, or BNPL accepted at checkout.
                  </p>
                </div>
              </label>
              <p className="text-xs text-slate-500 pt-1">
                You&apos;ll be redirected to our secure secure billing checkout after submitting.
              </p>
            </div>
          )}

          {fundingType === 'employer' && (
            <div className="rounded-xl border border-brand-green-200 bg-brand-green-50 p-4 flex gap-3">
              <CheckCircle className="w-5 h-5 text-brand-green-600 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-brand-green-900">No payment required today</p>
                <p className="text-xs text-brand-green-800 mt-0.5">
                  Submit your application and our team will verify your funding eligibility within
                  1–2 business days.
                </p>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-slate-900 px-6 py-3.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Submitting…
              </>
            ) : fundingType === 'self_pay' ? (
              <>
                <CreditCard className="w-4 h-4" /> Submit &amp; Pay
              </>
            ) : (
              'Submit Application'
            )}
          </button>
          <p className="text-center text-xs text-black">
            By submitting you agree to our{' '}
            <Link href="/legal/privacy" className="underline">
              Privacy Policy
            </Link>
            .
          </p>
        </form>
      </div>
    </main>
  );
}
