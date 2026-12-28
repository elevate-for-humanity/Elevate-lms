'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';

/**
 * Invicta Plugins tab.
 *
 * Elizabeth's model, rendered honestly:
 *  - the catalog lists EVERY plugin to every customer, each showing
 *    the Invicta plan it requires — the list itself is the upgrade
 *    case for a basic-plan customer;
 *  - the doors (trial / use / subscribe) open only when the server
 *    says the customer's plan meets the plugin's tier — every action
 *    below is re-checked server-side, this component only presents
 *    the state the API returns;
 *  - a plugin trial is a free-credit allowance in the plugin's own
 *    trial wallet; when it is used up, the only continuation offered
 *    here is the plugin's own subscription on its own product site.
 */

type PluginTrial = {
  status: 'not_started' | 'active' | 'exhausted' | 'ended' | 'subscribed' | 'unavailable';
  allowanceCredits: number;
  usedCredits: number;
  remainingCredits: number;
  trialEndsAt: string | null;
};

type PluginEntry = {
  slug: string;
  name: string;
  blurb: string;
  availability: 'live' | 'packaging' | 'in-development';
  requiredTier: number;
  requiredPlanName: string;
  unlocked: boolean;
  trialAllowanceCredits: number;
  primaryAction: { operation: string; label: string; credits: number } | null;
  productHref: string;
  appHref: string;
  trial: PluginTrial | null;
};

type PluginsResponse = {
  customerTier: number;
  customerPlanSlug: string | null;
  planUrl: string;
  plugins: PluginEntry[];
};

type JobState = {
  status: string;
  phase: string | null;
  completedChunks: number;
  editUrl: string | null;
  error: string | null;
};

const PLAN_NAMES: Record<string, string> = {
  'invicta-personal': 'Invicta Personal',
  'invicta-pro': 'Invicta Pro',
  'invicta-business': 'Invicta Business',
};

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

export function InvictaPlugins() {
  const [data, setData] = useState<PluginsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startingTrial, setStartingTrial] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [brief, setBrief] = useState('');
  const [generating, setGenerating] = useState(false);
  const [job, setJob] = useState<JobState | null>(null);
  const stopPollingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/plugins', { cache: 'no-store' });
      if (!res.ok) throw new Error('plugins');
      setData((await res.json()) as PluginsResponse);
      setLoadError(null);
    } catch {
      setLoadError('The plugin catalog could not be loaded. Retrying shortly.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => {
    stopPollingRef.current = true;
  }, []);

  const builder = data?.plugins.find((entry) => entry.slug === 'website-builder') ?? null;

  async function startTrial() {
    if (startingTrial) return;
    setStartingTrial(true);
    setActionError(null);
    try {
      const res = await fetch('/api/apps/invicta/plugins/website-builder/trial', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionError(typeof body?.error === 'string' ? body.error : 'The trial could not be started.');
        return;
      }
      await load();
    } catch {
      setActionError('The trial could not be started. Check your connection and try again.');
    } finally {
      setStartingTrial(false);
    }
  }

  async function pollJob(statusUrl: string) {
    // The builder's durable generation advances in chunks: each POST
    // advance runs until its budget ends, then the next continues from
    // checkpoints. Finished chunks are never re-run or re-billed.
    for (let attempt = 0; attempt < 40 && !stopPollingRef.current; attempt += 1) {
      try {
        const advance = await fetch(statusUrl, { method: 'POST' });
        const body = await advance.json().catch(() => ({}));
        if (advance.status === 200 && body?.website) {
          setJob({
            status: 'completed',
            phase: 'completed',
            completedChunks: 0,
            editUrl: typeof body.editUrl === 'string' ? body.editUrl : null,
            error: null,
          });
          await load();
          return;
        }
        const statusRes = await fetch(statusUrl, { cache: 'no-store' });
        const status = await statusRes.json().catch(() => ({}));
        setJob({
          status: typeof status?.status === 'string' ? status.status : 'running',
          phase: typeof status?.phase === 'string' ? status.phase : null,
          completedChunks: typeof status?.completedChunks === 'number' ? status.completedChunks : 0,
          editUrl: null,
          error: typeof status?.error === 'string' ? status.error : null,
        });
        if (status?.status === 'completed') {
          const result = status?.result;
          setJob({
            status: 'completed',
            phase: 'completed',
            completedChunks: typeof status?.completedChunks === 'number' ? status.completedChunks : 0,
            editUrl: typeof result?.editUrl === 'string' ? result.editUrl : null,
            error: null,
          });
          await load();
          return;
        }
        if (status?.status === 'failed') return;
      } catch {
        // A dropped advance keeps running server-side; keep polling.
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }

  async function generate() {
    if (generating) return;
    setGenerating(true);
    setActionError(null);
    setJob(null);
    try {
      const res = await fetch('/api/apps/invicta/plugins/website-builder/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ businessName, brief }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || typeof body?.statusUrl !== 'string') {
        setActionError(typeof body?.error === 'string' ? body.error : 'Generation could not be started.');
        if (res.status === 402 || res.status === 409) await load();
        return;
      }
      setJob({ status: 'queued', phase: 'queued', completedChunks: 0, editUrl: null, error: null });
      stopPollingRef.current = false;
      void pollJob(body.statusUrl);
    } catch {
      setActionError('Generation could not be started. Check your connection and try again.');
    } finally {
      setGenerating(false);
    }
  }

  if (!data) {
    return (
      <section aria-label="Plugins" className="rounded-2xl border border-neutral-200 p-4 sm:p-5">
        <h2 className="text-lg font-semibold text-neutral-900">Plugins</h2>
        <p className="mt-2 text-sm text-neutral-600">{loadError ?? 'Loading the plugin catalog…'}</p>
      </section>
    );
  }

  const planName = data.customerPlanSlug ? PLAN_NAMES[data.customerPlanSlug] ?? data.customerPlanSlug : null;

  const CATEGORIES: Array<{ id: string; label: string; slugs: string[] }> = [
    { id: 'build', label: 'Build', slugs: ['website-builder'] },
    { id: 'learn', label: 'Learn', slugs: ['course-builder'] },
    { id: 'grants', label: 'Grants', slugs: ['grants', 'sam-gov'] },
    { id: 'media', label: 'Media', slugs: ['video-studio'] },
  ];
  const queryText = query.trim().toLowerCase();
  const visible = data.plugins.filter(
    (entry) => !queryText || `${entry.name} ${entry.blurb}`.toLowerCase().includes(queryText),
  );
  const grouped = CATEGORIES.map((category) => ({
    ...category,
    entries: visible.filter((entry) => category.slugs.includes(entry.slug)),
  })).filter((category) => category.entries.length > 0);
  const uncategorized = visible.filter(
    (entry) => !CATEGORIES.some((category) => category.slugs.includes(entry.slug)),
  );
  if (uncategorized.length > 0) {
    grouped.push({ id: 'more', label: 'More', slugs: [], entries: uncategorized });
  }

  return (
    <section aria-label="Plugins">
      <div>
        <h2 className="text-xl font-bold text-neutral-900">Plugins</h2>
        <p className="mt-1 text-sm text-neutral-600">
          Tools that plug into your Invicta account
          {planName ? (
            <>
              {' '}— your plan is <span className="font-semibold text-neutral-900">{planName}</span>
            </>
          ) : (
            <> — you are not on a paid Invicta plan yet</>
          )}
          . On a qualifying plan, each starts with a free trial allowance.
        </p>
        <label htmlFor="invicta-plugins-search" className="sr-only">
          Search plugins
        </label>
        <input
          id="invicta-plugins-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search plugins…"
          className="mt-4 w-full rounded-full border border-neutral-300 px-4 py-2.5 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
        />
      </div>

      {grouped.map((category) => (
        <div key={category.id} className="mt-7">
          <h3 className="text-xs font-semibold uppercase tracking-widest text-neutral-400">{category.label}</h3>
          <div className="mt-3 space-y-4">
            {category.entries.map((entry) => (
              <article key={entry.slug} className="rounded-2xl border border-neutral-200 p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <span
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-base font-black text-amber-900"
                    aria-hidden
                  >
                    {entry.name.replace(/[^A-Za-z]/g, '').slice(0, 1)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-base font-semibold text-neutral-900">{entry.name}</h4>
                      <span className="rounded-full border border-neutral-300 px-2.5 py-0.5 text-xs font-semibold text-neutral-700">
                        {entry.requiredPlanName}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-sm text-neutral-600">{entry.blurb}</p>
                    <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-neutral-400">
                      {entry.availability === 'live'
                        ? entry.unlocked
                          ? 'Try now'
                          : 'Included with a higher plan'
                        : entry.availability === 'packaging'
                          ? 'Coming soon'
                          : 'In development'}
                    </p>
                  </div>
                </div>

            {entry.availability === 'in-development' && (
              <p className="mt-3 text-sm font-medium text-neutral-500">In development — not open yet.</p>
            )}

            {entry.availability === 'packaging' && (
              <div className="mt-3">
                <p className="text-sm font-medium text-neutral-500">Opening as an Invicta plugin soon.</p>
                {entry.productHref && (
                  <p className="mt-2 text-sm">
                    <Link href={entry.productHref} className="font-semibold text-neutral-900 underline">
                      See {entry.name} today
                    </Link>
                  </p>
                )}
              </div>
            )}

            {entry.availability === 'live' && !entry.unlocked && (
              <div className="mt-3 rounded-xl bg-neutral-50 p-3">
                <p className="text-sm text-neutral-700">
                  Included with {entry.requiredPlanName}. Upgrade your Invicta plan to start the free{' '}
                  {entry.name} trial ({entry.trialAllowanceCredits} trial credits).
                </p>
                <Link
                  href={data.planUrl}
                  className="mt-2 inline-block rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white"
                >
                  Upgrade to {entry.requiredPlanName}
                </Link>
              </div>
            )}

            {entry.availability === 'live' && entry.unlocked && entry.trial?.status === 'not_started' && (
              <div className="mt-3">
                <p className="text-sm text-neutral-700">
                  Your plan includes the {entry.name} plugin. Start its free trial —{' '}
                  {entry.trialAllowanceCredits} trial credits, drawn from the trial allowance, never
                  from your Invicta credit balance.
                </p>
                <button
                  type="button"
                  onClick={startTrial}
                  disabled={startingTrial}
                  className="mt-2 rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {startingTrial ? 'Starting…' : `Start the free ${entry.name} trial`}
                </button>
              </div>
            )}

            {entry.availability === 'live' && entry.unlocked && entry.trial?.status === 'subscribed' && (
              <div className="mt-3">
                <p className="text-sm text-neutral-700">
                  You already have the full {entry.name} subscription — it is yours to use any time.
                </p>
                <Link
                  href={entry.appHref}
                  className="mt-2 inline-block rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white"
                >
                  Open {entry.name}
                </Link>
              </div>
            )}

            {entry.availability === 'live' &&
              entry.unlocked &&
              (entry.trial?.status === 'exhausted' || entry.trial?.status === 'ended') && (
                <div className="mt-3 rounded-xl bg-neutral-50 p-3">
                  <p className="text-sm text-neutral-700">
                    {entry.trial.status === 'exhausted'
                      ? `Your ${entry.name} trial credits are used up.`
                      : `Your ${entry.name} plugin trial has ended.`}{' '}
                    Your trial website is already in your {entry.name} workspace — continue there with
                    the full {entry.name} subscription, on the same account.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Link
                      href={entry.productHref}
                      className="inline-block rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white"
                    >
                      Get the full {entry.name}
                    </Link>
                    <Link
                      href={entry.appHref}
                      className="inline-block rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900"
                    >
                      Open my workspace
                    </Link>
                  </div>
                </div>
              )}

            {entry.availability === 'live' && entry.unlocked && entry.trial?.status === 'active' && (
              <div className="mt-3">
                <p className="text-sm text-neutral-700">
                  Trial active — <span className="font-semibold text-neutral-900">{entry.trial.remainingCredits}</span>{' '}
                  of {entry.trial.allowanceCredits} trial credits left
                  {entry.trial.trialEndsAt ? <> · trial ends {formatDate(entry.trial.trialEndsAt)}</> : null}.
                  One website generation uses {entry.primaryAction?.credits ?? 0} trial credits.
                </p>

                {entry.slug === 'website-builder' && (
                  <div className="mt-3 space-y-3">
                    <div>
                      <label htmlFor="plugin-builder-name" className="text-sm font-medium text-neutral-900">
                        Business name
                      </label>
                      <input
                        id="plugin-builder-name"
                        value={businessName}
                        onChange={(event) => setBusinessName(event.target.value)}
                        placeholder="e.g. Bright Path Tutoring"
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="plugin-builder-brief" className="text-sm font-medium text-neutral-900">
                        Describe the website you want
                      </label>
                      <textarea
                        id="plugin-builder-brief"
                        value={brief}
                        onChange={(event) => setBrief(event.target.value)}
                        rows={5}
                        placeholder="What the business does, who it serves, the pages and details that matter…"
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={generate}
                      disabled={generating || (job !== null && job.status !== 'completed' && job.status !== 'failed')}
                      className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {generating ? 'Starting…' : 'Generate my website'}
                    </button>

                    {job && job.status !== 'completed' && job.status !== 'failed' && (
                      <p className="text-sm text-neutral-600" role="status">
                        Building your website — {job.phase ?? job.status}
                        {job.completedChunks > 0 ? ` · ${job.completedChunks} sections finished` : ''}. This
                        takes a few minutes; finished sections are saved as they complete.
                      </p>
                    )}
                    {job?.status === 'failed' && (
                      <p className="text-sm font-medium text-red-700" role="alert">
                        Generation failed{job.error ? `: ${job.error}` : ''}. No trial credits were charged
                        for a failed build.
                      </p>
                    )}
                    {job?.status === 'completed' && (
                      <div className="rounded-xl bg-neutral-50 p-3">
                        <p className="text-sm font-semibold text-neutral-900">Your website is built.</p>
                        <p className="mt-1 text-sm text-neutral-700">
                          It lives in your Website Builder workspace. Keep shaping it there — and when
                          your trial credits are used up, the full Website Builder subscription
                          continues on the same account.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {job.editUrl && (
                            <Link
                              href={job.editUrl}
                              className="inline-block rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white"
                            >
                              Open my website
                            </Link>
                          )}
                          <Link
                            href={entry.appHref}
                            className="inline-block rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900"
                          >
                            Open the Website Builder
                          </Link>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
              </article>
            ))}
          </div>
        </div>
      ))}
      {visible.length === 0 && (
        <p className="mt-6 text-sm text-neutral-600">No plugins match “{query.trim()}”.</p>
      )}

      {actionError && (
        <p className="mt-4 text-sm font-medium text-red-700" role="alert">
          {actionError}
        </p>
      )}
      {builder === null && loadError && (
        <p className="mt-4 text-sm text-neutral-600">{loadError}</p>
      )}
    </section>
  );
}
