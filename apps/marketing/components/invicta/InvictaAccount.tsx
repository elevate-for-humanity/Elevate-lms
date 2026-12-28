'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

/**
 * Invicta — Usage.
 *
 * ChatGPT's Usage structure, Invicta's numbers: plan + price + View
 * plans; two quiet meters (credits remaining; trial credits remaining
 * with its reset); Add credits and auto-reload (managed with the
 * payment method in Store billing); and the real credit-history list
 * from the account ledger. Credits live here and in Settings — never
 * shouted from a header block.
 */

type AccessProp = {
  allowed: boolean;
  isAdmin: boolean;
  plan: string;
  status: string;
  reason: string | null;
  upgradeUrl: string | null;
};

type SubscriptionProp = {
  status: string;
  plan: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
} | null;

type LedgerEntry = {
  id: string;
  operation: string;
  credits_delta: number;
  balance_after: number;
  source: string;
  created_at: string;
};

type AccountResponse = {
  creditBalance: number | null;
  creditLedger: LedgerEntry[];
  billingUrl: string;
  planUrl: string;
};

/** Elizabeth's ruled Invicta prices (one catalog source in the DB;
 *  these mirror it for display, keyed by plan slug). */
const PLAN_FACTS: Record<string, { name: string; priceMonthly: number; creditsMonthly: number }> = {
  'invicta-personal': { name: 'Invicta Personal', priceMonthly: 20, creditsMonthly: 60 },
  'invicta-pro': { name: 'Invicta Pro', priceMonthly: 60, creditsMonthly: 250 },
  'invicta-business': { name: 'Invicta Business', priceMonthly: 120, creditsMonthly: 700 },
};

const TRIAL_CREDITS = 25;
const TRIAL_DAYS = 14;

const LEDGER_TITLES: Record<string, string> = {
  trial_grant: 'Trial grant',
  studio_job: 'Studio job',
  browser_job: 'Browser task',
  credit_purchase: 'Credit purchase',
  plan_grant: 'Plan credits',
  monthly_grant: 'Monthly plan credits',
  refund: 'Refund',
  grade_upgrade: 'Site grade upgrade',
};

function ledgerTitle(entry: LedgerEntry): string {
  const known = LEDGER_TITLES[entry.operation];
  if (known) return known;
  const raw = entry.operation.replace(/[_-]+/g, ' ').trim();
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'Credit activity';
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

function daysUntil(value: string | null): number | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.max(0, Math.ceil((date.getTime() - Date.now()) / 86_400_000));
}

function Meter({ label, valueText, percent }: { label: string; valueText: string; percent: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium text-neutral-800">{label}</p>
        <p className="text-sm font-semibold text-neutral-900">{valueText}</p>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-neutral-100" role="img" aria-label={`${label}: ${valueText}`}>
        <div className="h-full rounded-full bg-amber-500" style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

export function InvictaUsage({
  userEmail,
  access,
  subscription,
}: {
  userEmail: string;
  access: AccessProp;
  subscription: SubscriptionProp;
}) {
  const [account, setAccount] = useState<AccountResponse | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/apps/invicta/account', { cache: 'no-store' });
        if (!res.ok) return;
        setAccount((await res.json()) as AccountResponse);
      } catch {
        // The plan line renders from props; the ledger retries next visit.
      }
    })();
  }, []);

  const planSlug = (subscription?.plan || access.plan || '').toString();
  const facts = PLAN_FACTS[planSlug];
  const planName = facts?.name ?? (planSlug || '—');
  const status = subscription?.status || access.status;
  const isTrial = status === 'trial';
  const balance = account?.creditBalance ?? null;
  const trialDays = isTrial ? daysUntil(subscription?.trialEndsAt ?? null) : null;

  const creditsCeiling = isTrial ? TRIAL_CREDITS : facts?.creditsMonthly ?? null;
  const creditsPercent =
    balance !== null && creditsCeiling && creditsCeiling > 0 ? (balance / creditsCeiling) * 100 : 0;
  const trialPercent =
    trialDays !== null ? ((TRIAL_DAYS - Math.min(trialDays, TRIAL_DAYS)) / TRIAL_DAYS) * 100 : 0;

  const planUrl = account?.planUrl || '/store/apps/invicta';
  const billingUrl = account?.billingUrl || '/store/account/billing';

  return (
    <div>
      <h2 className="text-xl font-bold text-neutral-900">Usage</h2>
      <p className="mt-0.5 truncate text-sm text-neutral-500">{userEmail}</p>

      <section className="mt-6" aria-label="Plan">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-base font-semibold text-neutral-900">
            {planName}
            {facts ? <span className="font-normal text-neutral-600"> — ${facts.priceMonthly}/mo</span> : null}
            {isTrial ? <span className="font-normal text-neutral-600"> — free trial</span> : null}
          </p>
          <Link href={planUrl} className="text-sm font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4">
            View plans
          </Link>
        </div>
        <p className="mt-1 text-sm text-neutral-600">
          Status: {status}
          {!isTrial && subscription?.currentPeriodEnd
            ? ` — current period ends ${formatDate(subscription.currentPeriodEnd)}`
            : ''}
        </p>
      </section>

      <section className="mt-8 space-y-6" aria-label="Credit meters">
        <Meter
          label="Credits remaining"
          valueText={
            balance === null
              ? '—'
              : creditsCeiling
                ? `${balance} of ${creditsCeiling}`
                : `${balance}`
          }
          percent={creditsPercent}
        />
        {isTrial && (
          <Meter
            label="Trial credits remaining"
            valueText={
              balance === null
                ? '—'
                : `${balance} of ${TRIAL_CREDITS} — trial ends ${formatDate(subscription?.trialEndsAt ?? null)}${
                    trialDays !== null ? ` (${trialDays} day${trialDays === 1 ? '' : 's'} left)` : ''
                  }`
            }
            percent={trialPercent}
          />
        )}
      </section>

      <section className="mt-8 flex flex-wrap gap-x-6 gap-y-2" aria-label="Top up">
        <Link href={planUrl} className="text-sm font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4">
          Add credits
        </Link>
        <Link href={billingUrl} className="text-sm font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4">
          Auto-reload &amp; payment method — Store billing
        </Link>
      </section>

      <section className="mt-10" aria-label="Credit history">
        <h3 className="text-base font-semibold text-neutral-900">Credit history</h3>
        {!account ? (
          <p className="mt-2 text-sm text-neutral-600">Loading your credit history…</p>
        ) : account.creditLedger.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-600">No credit activity yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-neutral-100">
            {account.creditLedger.map((entry) => (
              <li key={entry.id} className="flex items-baseline justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-neutral-900">{ledgerTitle(entry)}</span>
                  <span className="block text-xs text-neutral-500">{formatDate(entry.created_at)}</span>
                </span>
                <span className={`shrink-0 text-sm font-semibold ${entry.credits_delta < 0 ? 'text-neutral-900' : 'text-emerald-700'}`}>
                  {entry.credits_delta > 0 ? `+${entry.credits_delta}` : entry.credits_delta} · balance {entry.balance_after}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
