'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, Coins, RefreshCw, Sparkles } from 'lucide-react';

interface InvictaPlan {
  slug: string;
  name: string;
  priceMonthly: number;
  creditsMonthly: number;
}

interface Customer {
  subscription_id: string;
  user_id: string | null;
  name: string | null;
  email: string | null;
  plan: string | null;
  status: string | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  credit_balance: number;
  credits_lifetime_used: number;
  updated_at: string | null;
}

interface CreditActivity {
  id: string;
  user_id: string | null;
  name: string | null;
  email: string | null;
  operation: string;
  credits_delta: number;
  balance_after: number;
  source: string;
  created_at: string;
}

interface StudioRun {
  id: string;
  user_id: string | null;
  name: string | null;
  email: string | null;
  goal: string;
  status: string;
  created_at: string;
  completed_at: string | null;
}

interface CrmResponse {
  plans: InvictaPlan[];
  summary: {
    total_customers: number;
    active: number;
    trialing: number;
    past_due: number;
    canceled: number;
    credits_outstanding: number;
    credits_lifetime_granted: number;
    credits_lifetime_used: number;
  };
  customers: Customer[];
  recent_credit_activity: CreditActivity[];
  recent_runs: StudioRun[];
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

function formatDateTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function planLabel(plans: InvictaPlan[], slug: string | null): string {
  if (!slug) return '—';
  return plans.find((plan) => plan.slug === slug)?.name ?? slug;
}

export default function InvictaCrmClient() {
  const [data, setData] = useState<CrmResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/invicta');
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? 'Failed to load');
      setData((await res.json()) as CrmResponse);
      setError(null);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const summaryCards = data
    ? [
        { label: 'Customers', value: data.summary.total_customers },
        { label: 'Active', value: data.summary.active },
        { label: 'Trialing', value: data.summary.trialing },
        { label: 'Past due', value: data.summary.past_due },
        { label: 'Canceled', value: data.summary.canceled },
        { label: 'Credits outstanding', value: data.summary.credits_outstanding },
        { label: 'Credits used (lifetime)', value: data.summary.credits_lifetime_used },
      ]
    : [];

  return (
    <div className="mx-auto w-full max-w-screen-2xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/studio"
            className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 hover:text-slate-900"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Admin AI Studio
          </Link>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-black text-slate-950">
            <Sparkles className="h-6 w-6 text-cyan-700" aria-hidden="true" />
            Invicta CRM
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Invicta customers, subscriptions, trials, credit wallets, and studio jobs. Read-only —
            records are managed by the subscription and credit ledger systems.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      <Link
        href="/studio/invicta/access"
        className="flex items-center justify-between gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-900 hover:bg-slate-50"
      >
        <span>Access counter — how many people have Invicta: real customers vs test accounts</span>
        <span aria-hidden="true">&rarr;</span>
      </Link>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
          {error}
        </div>
      ) : null}

      {loading && !data ? (
        <p className="text-sm text-slate-500">Loading Invicta customers…</p>
      ) : data ? (
        <>
          <section aria-label="Invicta summary" className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            {summaryCards.map((card) => (
              <div key={card.label} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{card.label}</p>
                <p className="mt-1 text-2xl font-black text-slate-950">{card.value}</p>
              </div>
            ))}
          </section>

          <section aria-label="Invicta plans" className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="text-sm font-black text-slate-950">Catalog plans</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {data.plans.map((plan) => (
                <span
                  key={plan.slug}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700"
                >
                  {plan.name} — ${plan.priceMonthly}/mo · {plan.creditsMonthly} credits/mo
                </span>
              ))}
              {data.plans.length === 0 ? <span className="text-sm text-slate-500">No active plans.</span> : null}
            </div>
          </section>

          <section aria-label="Invicta customers" className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <h2 className="px-4 pt-4 text-sm font-black text-slate-950">Customers</h2>
            <table className="mt-2 w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-y border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2 font-bold">Customer</th>
                  <th className="px-4 py-2 font-bold">Plan</th>
                  <th className="px-4 py-2 font-bold">Status</th>
                  <th className="px-4 py-2 font-bold">Trial ends</th>
                  <th className="px-4 py-2 font-bold">Period ends</th>
                  <th className="px-4 py-2 text-right font-bold">Credit balance</th>
                  <th className="px-4 py-2 text-right font-bold">Credits used</th>
                </tr>
              </thead>
              <tbody>
                {data.customers.map((customer) => (
                  <tr key={customer.subscription_id} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{customer.name ?? 'Unnamed customer'}</p>
                      <p className="text-xs text-slate-500">{customer.email ?? customer.user_id ?? '—'}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{planLabel(data.plans, customer.plan)}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                        {customer.status ?? '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{formatDate(customer.trial_ends_at)}</td>
                    <td className="px-4 py-3 text-slate-700">{formatDate(customer.current_period_end)}</td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">{customer.credit_balance}</td>
                    <td className="px-4 py-3 text-right text-slate-700">{customer.credits_lifetime_used}</td>
                  </tr>
                ))}
                {data.customers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                      No Invicta subscriptions yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>

          <div className="grid gap-6 xl:grid-cols-2">
            <section aria-label="Recent studio jobs" className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="text-sm font-black text-slate-950">Recent studio jobs</h2>
              <ul className="mt-3 space-y-3">
                {data.recent_runs.map((run) => (
                  <li key={run.id} className="border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                    <p className="line-clamp-2 text-sm font-semibold text-slate-900">{run.goal}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {run.name ?? run.email ?? 'Customer'} · {run.status} · {formatDateTime(run.created_at)}
                    </p>
                  </li>
                ))}
                {data.recent_runs.length === 0 ? (
                  <li className="text-sm text-slate-500">No studio jobs from Invicta customers yet.</li>
                ) : null}
              </ul>
            </section>

            <section aria-label="Recent credit activity" className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="flex items-center gap-2 text-sm font-black text-slate-950">
                <Coins className="h-4 w-4 text-cyan-700" aria-hidden="true" />
                Recent credit activity
              </h2>
              <ul className="mt-3 space-y-3">
                {data.recent_credit_activity.map((entry) => (
                  <li key={entry.id} className="border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                    <p className="text-sm font-semibold text-slate-900">
                      {entry.operation}{' '}
                      <span className={entry.credits_delta >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                        {entry.credits_delta >= 0 ? '+' : ''}
                        {entry.credits_delta}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {entry.name ?? entry.email ?? 'Customer'} · {entry.source} · balance {entry.balance_after} ·{' '}
                      {formatDateTime(entry.created_at)}
                    </p>
                  </li>
                ))}
                {data.recent_credit_activity.length === 0 ? (
                  <li className="text-sm text-slate-500">No credit activity yet.</li>
                ) : null}
              </ul>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
