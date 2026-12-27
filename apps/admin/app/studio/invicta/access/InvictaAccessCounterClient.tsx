'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, RefreshCw, Users } from 'lucide-react';

interface Person {
  user_id: string;
  name: string | null;
  email: string | null;
  plan: string | null;
  plan_label: string;
  status: string | null;
  signed_up_at: string | null;
  last_sign_in_at: string | null;
  last_chat_at: string | null;
  last_job_at: string | null;
}

interface Bucket {
  total: number;
  trial: number;
  paid: number;
  by_tier: Array<{ plan: string; label: string; count: number }>;
  signups_today: number;
  signups_last_7_days: number;
  people: Person[];
}

interface CounterResponse {
  as_of: string;
  real: Bucket;
  test: Bucket;
}

function formatDateTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function PeopleTable({ people, emptyText }: { people: Person[]; emptyText: string }) {
  if (people.length === 0) {
    return <p className="px-4 py-6 text-center text-sm text-slate-500">{emptyText}</p>;
  }
  return (
    <table className="w-full min-w-[820px] text-left text-sm">
      <thead>
        <tr className="border-y border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <th className="px-4 py-2 font-bold">Person</th>
          <th className="px-4 py-2 font-bold">Plan</th>
          <th className="px-4 py-2 font-bold">Status</th>
          <th className="px-4 py-2 font-bold">Signed up</th>
          <th className="px-4 py-2 font-bold">Last sign-in</th>
          <th className="px-4 py-2 font-bold">Last chat</th>
          <th className="px-4 py-2 font-bold">Last job</th>
        </tr>
      </thead>
      <tbody>
        {people.map((person) => (
          <tr key={person.user_id} className="border-b border-slate-100 last:border-0">
            <td className="px-4 py-3">
              <p className="font-semibold text-slate-900">{person.name ?? 'Unnamed'}</p>
              <p className="text-xs text-slate-500">{person.email ?? person.user_id}</p>
            </td>
            <td className="px-4 py-3 text-slate-700">{person.plan_label}</td>
            <td className="px-4 py-3">
              <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">
                {person.status ?? '—'}
              </span>
            </td>
            <td className="px-4 py-3 text-slate-700">{formatDateTime(person.signed_up_at)}</td>
            <td className="px-4 py-3 text-slate-700">{formatDateTime(person.last_sign_in_at)}</td>
            <td className="px-4 py-3 text-slate-700">{formatDateTime(person.last_chat_at)}</td>
            <td className="px-4 py-3 text-slate-700">{formatDateTime(person.last_job_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function InvictaAccessCounterClient() {
  const [data, setData] = useState<CounterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/invicta/access-counter', { cache: 'no-store' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? 'Failed to load');
      setData((await res.json()) as CounterResponse);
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

  const realCards = data
    ? [
        { label: 'On trial', value: data.real.trial },
        { label: 'Paid plans', value: data.real.paid },
        { label: 'Sign-ups today', value: data.real.signups_today },
        { label: 'Sign-ups last 7 days', value: data.real.signups_last_7_days },
      ]
    : [];

  return (
    <div className="mx-auto w-full max-w-screen-2xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            href="/studio/invicta"
            className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 hover:text-slate-900"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Invicta CRM
          </Link>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-black text-slate-950">
            <Users className="h-6 w-6 text-cyan-700" aria-hidden="true" />
            Invicta Access Counter
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            How many people have access to Invicta right now. Real customers are the headline —
            test accounts are counted separately below and never blended in. This page reads the
            live records every time it loads.
          </p>
          {data ? (
            <p className="mt-1 text-xs font-medium text-slate-500">
              Live data as of {formatDateTime(data.as_of)}
            </p>
          ) : null}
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

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
          {error}
        </div>
      ) : null}

      {loading && !data ? (
        <p className="text-sm text-slate-500">Loading the live counter…</p>
      ) : data ? (
        <>
          <section aria-label="Real customers with Invicta access" className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Real customers with Invicta access
            </p>
            <p className="mt-1 text-5xl font-black text-slate-950">{data.real.total}</p>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {realCards.map((card) => (
                <div key={card.label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{card.label}</p>
                  <p className="mt-1 text-xl font-black text-slate-950">{card.value}</p>
                </div>
              ))}
            </div>
            {data.real.by_tier.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {data.real.by_tier.map((tier) => (
                  <span
                    key={tier.plan}
                    className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700"
                  >
                    {tier.label}: {tier.count}
                  </span>
                ))}
              </div>
            ) : null}
          </section>

          <section aria-label="Real customers" className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <h2 className="px-4 pt-4 text-sm font-black text-slate-950">Real customers</h2>
            <div className="mt-2">
              <PeopleTable
                people={data.real.people}
                emptyText="No real customers yet. When someone signs up for Invicta, they will appear here."
              />
            </div>
          </section>

          <section aria-label="Test accounts" className="overflow-x-auto rounded-xl border border-dashed border-slate-300 bg-slate-50">
            <div className="px-4 pt-4">
              <h2 className="text-sm font-black text-slate-950">
                Test accounts — not customers ({data.test.total} with access)
              </h2>
              <p className="mt-1 max-w-2xl text-xs text-slate-600">
                QA and review accounts used by our own testing. They are counted here only, never in
                the customer numbers above. The Google Play reviewer login stays in place while the
                Play review is pending.
              </p>
              {data.test.by_tier.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {data.test.by_tier.map((tier) => (
                    <span
                      key={tier.plan}
                      className="inline-flex items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700"
                    >
                      {tier.label}: {tier.count}
                    </span>
                  ))}
                </div>
              ) : null}
              <p className="mt-3 text-xs font-medium text-slate-500">
                Sign-ups today: {data.test.signups_today} · Last 7 days: {data.test.signups_last_7_days}
              </p>
            </div>
            <div className="mt-2 bg-white">
              <PeopleTable people={data.test.people} emptyText="No test accounts hold Invicta access." />
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
