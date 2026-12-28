'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Invicta hub — Feed.
 *
 * A plain timeline of what has happened on the account: jobs
 * starting, finishing, and failing, credit movements, and workspace
 * provisioning. Informational — job detail lives in Studio.
 */

type FeedItem = {
  id: string;
  kind: 'job_started' | 'job_completed' | 'job_failed' | 'credit' | 'provisioning' | 'digest';
  title: string;
  detail: string | null;
  at: string;
  runId: string | null;
};

const POLL_INTERVAL_MS = 15000;

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function kindLabel(kind: FeedItem['kind']): string {
  switch (kind) {
    case 'job_started':
      return 'Job started';
    case 'job_completed':
      return 'Completed';
    case 'job_failed':
      return 'Failed';
    case 'credit':
      return 'Credits';
    case 'provisioning':
      return 'Workspace';
    case 'digest':
      return 'Digest';
    default:
      return kind;
  }
}

function kindClasses(kind: FeedItem['kind']): string {
  switch (kind) {
    case 'job_completed':
      return 'bg-emerald-100 text-emerald-900';
    case 'job_failed':
      return 'bg-red-100 text-red-900';
    case 'credit':
      return 'bg-indigo-100 text-indigo-900';
    case 'provisioning':
      return 'bg-amber-100 text-amber-900';
    case 'digest':
      return 'bg-sky-100 text-sky-900';
    default:
      return 'bg-neutral-200 text-neutral-700';
  }
}

export function InvictaFeed() {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadFeed = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/feed', { cache: 'no-store' });
      if (!res.ok) throw new Error('feed');
      const data = (await res.json()) as { items?: FeedItem[] };
      setItems(data.items ?? []);
      setLoadError(null);
    } catch {
      setLoadError('Your feed could not be refreshed. Retrying automatically.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadFeed();
    pollRef.current = setInterval(() => {
      void loadFeed();
    }, POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [loadFeed]);

  return (
    <div>
      <h2 className="text-lg font-semibold text-neutral-900">Feed</h2>
      <p className="mt-1 text-sm text-neutral-600">
        What has happened on your account — jobs, credits, your workspace, and the digests Invicta posts for you, newest first.
      </p>

      {loadError && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {loadError}
        </p>
      )}

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your feed…</p>
      ) : items.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">
          Nothing here yet — job activity, credit movements, and workspace updates will appear as they happen.
        </p>
      ) : (
        <ol className="mt-4 space-y-0">
          {items.map((item, index) => (
            <li key={item.id} className="relative flex gap-3 pb-5 last:pb-0">
              {index < items.length - 1 && (
                <span aria-hidden="true" className="absolute left-[5px] top-4 h-full w-px bg-neutral-200" />
              )}
              <span
                aria-hidden="true"
                className={`relative mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full border-2 border-white ${
                  item.kind === 'job_failed'
                    ? 'bg-red-500'
                    : item.kind === 'job_completed'
                      ? 'bg-emerald-500'
                      : 'bg-neutral-400'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${kindClasses(item.kind)}`}>
                    {kindLabel(item.kind)}
                  </span>
                  <span className="text-xs text-neutral-500">{formatDate(item.at)}</span>
                </div>
                <p className="mt-1 text-sm font-medium text-neutral-900">{item.title}</p>
                {item.detail && (
                  <p className={`mt-0.5 text-sm text-neutral-600 ${item.kind === 'digest' ? 'whitespace-pre-wrap' : ''}`}>
                    {item.detail}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}


