'use client';

import { useCallback, useEffect, useState } from 'react';

type MediaItem = {
  id: string;
  kind: 'image';
  prompt: string;
  uri: string | null;
  provider: string | null;
  credits_charged: number;
  created_at: string;
};

type MediaUsage = {
  createdToday: number;
  includedPerDay: number;
  nextImageCredits: number;
  balance: number | null;
  // Paid-plan gate (owner rule, Dec 28, 2026): picture generation is
  // a paid-plan capability. When allowed is false the surface shows
  // the upgrade door instead of the create form — the option is
  // never presented as available on trial/standard standing.
  generation?: { allowed: boolean; upgradeUrl?: string };
};

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export function InvictaMediaCreate() {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [usage, setUsage] = useState<MediaUsage | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/media', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error('media');
      setItems(data.items ?? []);
      if (data.usage) setUsage(data.usage as MediaUsage);
    } catch {
      // The create form still works if the first list read fails; the
      // next successful create reloads the list.
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !prompt.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/apps/invicta/media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data?.error === 'string' ? data.error : 'The image could not be created.');
        return;
      }
      setPrompt('');
      setNotice(
        typeof data?.charged === 'number' && data.charged > 0
          ? `Image created — ${data.charged} credit charged${typeof data.balance === 'number' ? `; your balance is ${data.balance} credits` : ''}. It is in your creations below.`
          : 'Image created — it is in your creations below.',
      );
      await load();
    } catch {
      setError('The image could not be created. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 border-t border-neutral-100 pt-6" aria-label="Create media">
      <h3 className="text-lg font-semibold text-neutral-900">Create an image</h3>
      {usage?.generation && !usage.generation.allowed ? (
        <>
          <p className="mt-1 text-sm text-neutral-600">
            Creating pictures with Invicta comes with a paid plan — Personal, Pro, or Business. On the free
            trial, Invicta builds your pages with drawn artwork instead. Your library below stays yours to
            browse and use.
          </p>
          <p className="mt-3">
            <a
              href={usage.generation.upgradeUrl ?? '/apps/invicta'}
              className="inline-block rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white"
            >
              See paid plans
            </a>
          </p>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-neutral-600">
            Describe it and Invicta makes it with the platform&apos;s image service. Your first{' '}
            {usage?.includedPerDay ?? 20} images each day are included with your paid plan; after that, each
            image costs {usage && usage.nextImageCredits > 0 ? usage.nextImageCredits : 1} credit
            {usage?.balance != null ? ` (your balance is ${usage.balance} credits)` : ''}. Creations stay in your
            library.
          </p>

          {error && (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>
          )}
          {notice && (
            <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>
          )}

          <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-2">
            <div className="min-w-64 flex-1">
              <label htmlFor="invicta-media-prompt" className="sr-only">Describe the image</label>
              <input
                id="invicta-media-prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="A golden phoenix over a sunrise skyline, editorial style…"
                maxLength={1000}
                className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
              />
            </div>
            <button type="submit" disabled={busy || !prompt.trim()} className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? 'Creating…' : 'Create image'}
            </button>
          </form>
        </>
      )}

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your creations…</p>
      ) : items.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">No creations yet — your first image will appear here.</p>
      ) : (
        <ul className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <li key={item.id} className="overflow-hidden rounded-2xl border border-neutral-200">
              {item.uri ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.uri} alt={item.prompt} className="aspect-square w-full object-cover" />
              ) : (
                <div className="flex aspect-square items-center justify-center bg-neutral-100 text-sm text-neutral-500">No preview</div>
              )}
              <div className="p-3">
                <p className="line-clamp-2 text-sm font-medium text-neutral-900">{item.prompt}</p>
                <p className="mt-0.5 text-xs text-neutral-500">
                  {formatDate(item.created_at)}{item.provider ? ` · ${item.provider}` : ''}
                  {item.credits_charged > 0 ? ` · ${item.credits_charged} credit${item.credits_charged === 1 ? '' : 's'}` : ''}
                </p>
                {item.uri && (
                  <a href={item.uri} target="_blank" rel="noreferrer" className="mt-1.5 inline-block text-sm font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4">
                    Open full size
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
