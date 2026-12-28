'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { InvictaMediaCreate } from './InvictaMediaCreate';

/**
 * Invicta hub — Library.
 *
 * Every deliverable finished jobs leave behind: artifacts and run
 * previews, grouped by the run that produced them, searchable and
 * filterable by space.
 */

type LibraryItem = {
  id: string;
  kind: 'artifact' | 'preview';
  name: string;
  artifactType: string | null;
  status: string;
  uri: string | null;
  runId: string | null;
  runGoal: string | null;
  created_at: string;
};

type SpaceOption = { id: string; name: string };

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export function InvictaLibrary({ onOpenJob }: { onOpenJob?: (runId: string) => void }) {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [query, setQuery] = useState('');
  const [spaceId, setSpaceId] = useState('');
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadItems = useCallback(async (q: string, space: string) => {
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (space) params.set('spaceId', space);
      const suffix = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(`/api/apps/invicta/library${suffix}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('library');
      const data = (await res.json()) as { items?: LibraryItem[] };
      setItems(data.items ?? []);
      setLoadError(null);
    } catch {
      setLoadError('Your library could not be loaded. Try again in a moment.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadItems('', '');
    (async () => {
      try {
        const res = await fetch('/api/apps/invicta/spaces', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { spaces?: SpaceOption[] };
        setSpaces(data.spaces ?? []);
      } catch {
        // The space filter is supplementary; the library works without it.
      }
    })();
  }, [loadItems]);

  function onQueryChange(value: string) {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void loadItems(value, spaceId);
    }, 300);
  }

  function onSpaceChange(value: string) {
    setSpaceId(value);
    void loadItems(query, value);
  }

  const filtering = query.trim() !== '' || spaceId !== '';

  return (
    <div>
      <h2 className="text-xl font-bold text-neutral-900">Library</h2>
      <p className="mt-1 text-sm text-neutral-600">
        Everything your jobs delivered — each row opens the file, or jumps back to the job that made it.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_220px]">
        <div>
          <label htmlFor="invicta-library-search" className="sr-only">
            Search the library
          </label>
          <input
            id="invicta-library-search"
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder="Search deliverables…"
            className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="invicta-library-space" className="sr-only">
            Filter by space
          </label>
          <select
            id="invicta-library-space"
            value={spaceId}
            onChange={(event) => onSpaceChange(event.target.value)}
            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
          >
            <option value="">All spaces</option>
            {spaces.map((space) => (
              <option key={space.id} value={space.id}>
                {space.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loadError && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {loadError}
        </p>
      )}

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your library…</p>
      ) : items.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">
          {filtering
            ? 'Nothing matches that search yet.'
            : 'No deliverables yet — finished jobs leave their artifacts here.'}
        </p>
      ) : (
        <ul className="mt-5 divide-y divide-neutral-100">
          {items.map((item) => (
            <li key={item.id} className="flex items-baseline justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-neutral-900">{item.name}</span>
                <span className="block truncate text-xs text-neutral-500">
                  {item.kind === 'preview' ? 'Preview' : (item.artifactType ?? 'Artifact')}
                  {item.runGoal ? ` · ${item.runGoal}` : ''} · {formatDate(item.created_at)}
                </span>
              </span>
              <span className="flex shrink-0 items-baseline gap-4">
                {item.runId && onOpenJob && (
                  <button
                    type="button"
                    onClick={() => onOpenJob(item.runId!)}
                    className="text-sm font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4"
                  >
                    Job
                  </button>
                )}
                {item.uri && (
                  <a
                    href={item.uri}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4"
                  >
                    {item.kind === 'preview' || item.artifactType === 'built_file' ? 'Open' : 'Download'}
                  </a>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      <InvictaMediaCreate />
    </div>
  );
}

