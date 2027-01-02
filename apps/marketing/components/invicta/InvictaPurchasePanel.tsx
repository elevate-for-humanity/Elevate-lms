'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Loader2 } from 'lucide-react';
import type { InvictaPlan } from '@/lib/invicta/plans';
import {
  INVICTA_PURCHASE_DISCLOSURE,
  INVICTA_REFUND_POLICY_URL,
} from '@/lib/invicta/refund-policy';
import { INVICTA_USER_AGREEMENT_URL } from '@/lib/invicta/user-agreement';
import { INVICTA_ADDENDUM_URL } from '@/lib/invicta/addendum';

export interface InvictaCreditPack {
  slug: string;
  name: string;
  description: string | null;
  priceCents: number;
  credits: number | null;
}

export interface InvictaWorkCreditPack {
  slug: string;
  name: string;
  description: string | null;
  /** Standard (premium) price in cents — the products table is the source. */
  priceCents: number;
  /** Autopay-deal price in cents (exactly half), carried on the product row. */
  autopayPriceCents: number | null;
  credits: number | null;
}

interface InvictaPurchasePanelProps {
  /** Plans from the DB catalog (getInvictaPlans), passed in by the server page. */
  plans: InvictaPlan[];
  /** Path of the page hosting this panel — used as the post-login return target on a 401. */
  redirectPath: string;
  /** 'full' shows plan subscribe buttons plus the trial action; 'trial' shows only the trial action. */
  mode?: 'full' | 'trial';
  trialDays?: number;
  trialCredits?: number;
  trialWorkCredits?: number;
  /** Where a successful trial start sends the user. */
  trialSuccessHref?: string;
}

function formatMonthlyPrice(value: number): string {
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;
}

function formatLimit(value: number | null, suffix: string): string {
  if (value === null) return `Unlimited ${suffix}`.trim();
  return `${value} ${suffix}`.trim();
}

function planFeatures(plan: InvictaPlan): string[] {
  return [
    `${plan.creditsMonthly} build credits / month`,
    formatLimit(plan.parallelSessions, 'parallel session' + (plan.parallelSessions === 1 ? '' : 's')),
    formatLimit(plan.codebaseRepos, 'codebase' + (plan.codebaseRepos === 1 ? '' : 's')),
    plan.replayRetentionDays === null
      ? 'Unlimited run replay retention'
      : `${plan.replayRetentionDays}-day run replay retention`,
    ...(plan.pooledCredits ? ['Pooled credits across the team'] : []),
  ];
}

export function InvictaPurchasePanel({
  plans,
  redirectPath,
  mode = 'full',
  trialDays = 14,
  trialCredits,
  trialWorkCredits,
  trialSuccessHref = '/apps/invicta/studio',
}: InvictaPurchasePanelProps) {
  const [agreementAccepted, setAgreementAccepted] = useState(false);
  const [addendumAccepted, setAddendumAccepted] = useState(false);
  const [signerName, setSignerName] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const goToLogin = () => {
    window.location.href = `/apps/invicta/signup?redirect=${encodeURIComponent(redirectPath)}`;
  };

  const postPurchaseAction = async (
    url: string,
    body: Record<string, unknown>,
  ): Promise<{ data: Record<string, unknown>; redirectedToLogin: boolean }> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 401) {
      goToLogin();
      return { data, redirectedToLogin: true };
    }
    if (!res.ok) {
      const message =
        (typeof data.error === 'string' && data.error) ||
        (typeof data.message === 'string' && data.message) ||
        'Something went wrong. Please try again.';
      throw new Error(message);
    }
    return { data, redirectedToLogin: false };
  };

  const startTrial = async () => {
    setError(null);
    if (!agreementAccepted) {
      setError('Accept the Invicta User Agreement to start your free trial.');
      return;
    }
    if (!addendumAccepted) {
      setError('Accept the Invicta Terms Addendum to start your free trial.');
      return;
    }
    setPending('trial');
    try {
      const { data, redirectedToLogin } = await postPurchaseAction('/api/apps/invicta/start-trial', {
        agreementAccepted: true,
        addendumAccepted: true,
        ...(signerName.trim() ? { signerName: signerName.trim() } : {}),
      });
      if (!redirectedToLogin) {
        // Pre-launch hold: the trial is saved, not started — send the
        // customer to the start-trial page, which shows the held place
        // and the launch-day start, instead of the gated studio.
        window.location.href =
          data.status === 'held' ? '/apps/invicta/start-trial' : trialSuccessHref;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The trial could not be started.');
      setPending(null);
    }
  };

  const subscribe = async (plan: InvictaPlan) => {
    setError(null);
    if (!agreementAccepted) {
      setError('Accept the Invicta User Agreement to subscribe.');
      return;
    }
    if (!addendumAccepted) {
      setError('Accept the Invicta Terms Addendum to subscribe.');
      return;
    }
    setPending(plan.slug);
    try {
      const { data, redirectedToLogin } = await postPurchaseAction('/api/apps/invicta/checkout', {
        plan: plan.slug,
        agreementAccepted: true,
        addendumAccepted: true,
        ...(signerName.trim() ? { signerName: signerName.trim() } : {}),
      });
      if (redirectedToLogin) return;
      if (typeof data.checkoutUrl === 'string' && data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      throw new Error('No checkout URL was returned. Please try again.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Checkout could not be started.');
      setPending(null);
    }
  };

  const busy = pending !== null;

  return (
    <div>
      {mode === 'full' && plans.length > 0 && (
        <p className="mx-auto mb-8 max-w-3xl text-center text-sm leading-6 text-slate-700">
          Personal is a Basic site, Pro is a Premium site, and Business is an Enterprise Grade
          site. Exceeding a grade&apos;s credit amount automatically upgrades you to the next
          tier, as described in the{' '}
          <Link href={INVICTA_ADDENDUM_URL} className="font-semibold text-amber-700 underline" target="_blank">
            Terms Addendum
          </Link>
          .
        </p>
      )}
      {mode === 'full' && plans.length > 0 && (
        <div className="grid gap-8 md:grid-cols-3">
          {plans.map((plan, index) => {
            const highlighted = plans.length > 1 && index === 1;
            return (
              <div
                key={plan.slug}
                className={`flex flex-col rounded-2xl p-8 ${
                  highlighted
                    ? 'bg-slate-950 text-white shadow-xl ring-4 ring-amber-400'
                    : 'border border-slate-200 bg-white'
                }`}
              >
                <h3 className={`text-2xl font-bold ${highlighted ? 'text-white' : 'text-slate-900'}`}>
                  {plan.name}
                </h3>
                <div className="mb-6 mt-4">
                  <span className="text-4xl font-bold">{formatMonthlyPrice(plan.priceMonthly)}</span>
                  <span className={highlighted ? 'text-amber-200' : 'text-slate-600'}>/mo</span>
                </div>
                <ul className="mb-8 flex-1 space-y-3">
                  {planFeatures(plan).map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-sm">
                      <Check
                        className={`h-5 w-5 flex-shrink-0 ${highlighted ? 'text-white' : 'text-amber-600'}`}
                      />
                      <span className={highlighted ? 'text-white' : 'text-slate-700'}>{feature}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => subscribe(plan)}
                  className={`flex w-full items-center justify-center gap-2 rounded-lg py-3 font-bold transition-colors disabled:opacity-60 ${
                    highlighted
                      ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                      : 'bg-slate-950 text-white hover:bg-slate-800'
                  }`}
                >
                  {pending === plan.slug ? <Loader2 className="h-5 w-5 animate-spin" /> : null}
                  Subscribe — {formatMonthlyPrice(plan.priceMonthly)}/mo
                </button>
              </div>
            );
          })}
        </div>
      )}

      {mode === 'full' && plans.length === 0 && (
        <p className="mx-auto max-w-lg rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-center text-sm font-medium text-amber-900">
          Invicta plans are temporarily unavailable. Please check back shortly — the free trial
          below can still be started.
        </p>
      )}

      <div className="mx-auto mt-10 max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 text-left shadow-sm">
        <label htmlFor="invicta-signer-name" className="block text-sm font-bold text-slate-900">
          Your name (optional — used as the signer name on your agreement acceptance)
        </label>
        <input
          id="invicta-signer-name"
          type="text"
          value={signerName}
          onChange={(event) => setSignerName(event.target.value)}
          placeholder="Full name"
          className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
          autoComplete="name"
        />

        <label className="mt-5 flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={agreementAccepted}
            onChange={(event) => setAgreementAccepted(event.target.checked)}
            className="mt-1 h-4 w-4 flex-shrink-0"
          />
          <span className="text-sm leading-6 text-slate-700">
            I agree to the{' '}
            <Link href={INVICTA_USER_AGREEMENT_URL} className="font-semibold text-amber-700 underline" target="_blank">
              Invicta User Agreement
            </Link>{' '}
            and the{' '}
            <Link href={INVICTA_REFUND_POLICY_URL} className="font-semibold text-amber-700 underline" target="_blank">
              Invicta Refund Policy
            </Link>
            . My acceptance is recorded with the agreement version I accepted.
          </span>
        </label>

        <label className="mt-4 flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={addendumAccepted}
            onChange={(event) => setAddendumAccepted(event.target.checked)}
            className="mt-1 h-4 w-4 flex-shrink-0"
          />
          <span className="text-sm leading-6 text-slate-700">
            I agree to the{' '}
            <Link href={INVICTA_ADDENDUM_URL} className="font-semibold text-amber-700 underline" target="_blank">
              Invicta Terms Addendum
            </Link>
            , which covers the grades of site, credit ceilings and automatic upgrades, business
            use, and lost work. My acceptance is recorded with the addendum version I accepted.
          </span>
        </label>
        <p className="mt-3 text-xs leading-5 text-slate-500">{INVICTA_PURCHASE_DISCLOSURE}</p>

        {error && (
          <p role="alert" className="mt-4 rounded-lg border border-brand-red-200 bg-brand-red-50 px-4 py-2 text-sm text-brand-red-700">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={startTrial}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-3 text-center font-bold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60"
        >
          {pending === 'trial' ? <Loader2 className="h-5 w-5 animate-spin" /> : null}
          Start free trial — up to {trialDays} days
          {typeof trialCredits === 'number'
            ? typeof trialWorkCredits === 'number'
              ? ` — ${trialCredits} studio credits + ${trialWorkCredits} Browser work credits included`
              : ` — ${trialCredits} credits included`
            : ''}
        </button>
        <p className="mt-3 text-center text-xs leading-5 text-slate-500">
          The free trial is free — no card is required, and no charge is made for starting or ending a trial. The trial ends when the
          trial credits run out or the {trialDays} days are up, whichever comes first. When the trial ends, studio access stops unless you hold a paid subscription or a positive balance of purchased credits — with purchased credits you keep working pay-as-you-go until the balance reaches zero, and you can add credits at any time to keep going without a plan.
        </p>
      </div>
    </div>
  );
}

/**
 * Credit packs section. Packs are DB store products (public.products,
 * category 'invicta-credits') sold through the store cart: each buy link
 * goes through the store checkout bridge, which adds the product to the
 * cart. Prices and credit counts come from the product rows, never code.
 */
export function InvictaCreditPacksSection({ packs }: { packs: InvictaCreditPack[] }) {
  if (packs.length === 0) return null;
  return (
    <section id="credits" className="border-y border-slate-200 bg-slate-50 px-4 py-14">
      <div className="mx-auto max-w-6xl">
        <h2 className="text-3xl font-black text-slate-950">Need more credits?</h2>
        <p className="mt-3 max-w-3xl leading-7 text-slate-700">
          Credit packs add build credits to your Invicta credit wallet on top of your plan&apos;s
          monthly allowance. Purchased credits do not expire while your account remains open, and
          every credit movement is written to your credit ledger.
        </p>
        <div className="mt-8 grid gap-6 md:grid-cols-3">
          {packs.map((pack) => (
            <article key={pack.slug} className="flex flex-col rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
              <h3 className="text-xl font-black text-slate-950">{pack.name}</h3>
              {pack.description && (
                <p className="mt-2 flex-1 text-sm font-medium leading-6 text-slate-700">{pack.description}</p>
              )}
              <div className="mb-5 mt-4">
                <span className="text-3xl font-bold text-slate-950">
                  ${(pack.priceCents / 100).toFixed(2)}
                </span>
                <span className="text-slate-600"> one-time</span>
              </div>
              <Link
                href={`/store/checkout/${pack.slug}`}
                className="block w-full rounded-lg bg-slate-950 py-3 text-center font-bold text-white hover:bg-slate-800"
              >
                Add to cart
              </Link>
            </article>
          ))}
        </div>
        <p className="mt-6 text-xs leading-5 text-slate-500">{INVICTA_PURCHASE_DISCLOSURE}</p>
      </div>
    </section>
  );
}

/**
 * Work-credit packs section (owner rulings, Dec 28, 2026). Work
 * credits are the Browser's own purse — a separate shelf from the
 * build-credit packs above, because the purses never pool. Both
 * prices are stated openly on every card: the standard price, and
 * the autopay price (exactly half) for customers with automatic
 * drafts on — an active Invicta subscription or automatic billing.
 * The deal needs no code: it is applied automatically at checkout
 * when the customer's billing records show automatic drafts
 * (lib/invicta/work-packs.ts). This is also the landing surface for
 * the zero-work-credit buy prompt (?reason=work-credits).
 */
export function InvictaWorkCreditPacksSection({ packs }: { packs: InvictaWorkCreditPack[] }) {
  if (packs.length === 0) return null;
  return (
    <section id="work-credits" className="border-b border-slate-200 bg-white px-4 py-14">
      <div className="mx-auto max-w-6xl">
        <h2 className="text-3xl font-black text-slate-950">Work credits — for the Browser</h2>
        <p className="mt-3 max-w-3xl leading-7 text-slate-700">
          Work credits are the Browser&apos;s own purse. When the Browser goes outside the app
          and works for you, it spends 5 work credits per job — never your build credits, and
          your build credits never pay for the Browser. Work credits do not expire while your
          account remains open, and every credit movement is written to your credit ledger.
        </p>
        <p className="mt-3 max-w-3xl leading-7 text-slate-700">
          <strong className="text-slate-950">The automatic-drafts deal:</strong> if you have
          automatic drafts on — an active Invicta subscription or automatic billing — every
          work-credit pack is half price. Both prices are on every pack below, and the lower
          price is applied automatically at checkout. No code, no coupon, nothing to ask for.
        </p>
        <div className="mt-8 grid gap-6 md:grid-cols-3">
          {packs.map((pack) => (
            <article key={pack.slug} className="flex flex-col rounded-2xl border border-slate-300 bg-white p-6 shadow-sm">
              <h3 className="text-xl font-black text-slate-950">{pack.name}</h3>
              {pack.description && (
                <p className="mt-2 flex-1 text-sm font-medium leading-6 text-slate-700">{pack.description}</p>
              )}
              <div className="mb-5 mt-4">
                <span className="text-3xl font-bold text-slate-950">
                  ${(pack.priceCents / 100).toFixed(2)}
                </span>
                <span className="text-slate-600"> one-time</span>
                {pack.autopayPriceCents != null && (
                  <p className="mt-1 text-sm font-bold text-amber-700">
                    With automatic drafts: ${(pack.autopayPriceCents / 100).toFixed(2)}
                  </p>
                )}
              </div>
              <Link
                href={`/store/checkout/${pack.slug}`}
                className="block w-full rounded-lg bg-slate-950 py-3 text-center font-bold text-white hover:bg-slate-800"
              >
                Add to cart
              </Link>
            </article>
          ))}
        </div>
        <p className="mt-6 text-xs leading-5 text-slate-500">{INVICTA_PURCHASE_DISCLOSURE}</p>
      </div>
    </section>
  );
}
