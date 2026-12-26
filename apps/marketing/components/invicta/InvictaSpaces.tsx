'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Invicta hub — Spaces.
 *
 * A space is a named workspace context (stack, environment, default
 * model and intensity) that jobs can run under. A space's runs are
 * shown through its library deliverables grouped by run — that
 * grouping is the server truth for which runs belong to the space,
 * and detach targets those run ids.
 */

type SpaceSettings = {
  stack: string | null;
  environment: string | null;
  default_model: string | null;
  default_intensity: string | null;
};

type Space = {
  id: string;
  name: string;
  description: string | null;
  settings: SpaceSettings;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  runCount: number;
};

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

type JobOption = { id: string; goal: string; status: string };

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function shortId(id: string): string {
  return id.length > 8 ? id.slice(0, 8) : id;
}

const inputClass =
  'mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none';

function settingsSummary(settings: SpaceSettings): string {
  const parts = [
    settings.stack ? `Stack: ${settings.stack}` : null,
    settings.environment ? `Environment: ${settings.environment}` : null,
    settings.default_model ? `Model: ${settings.default_model}` : null,
    settings.default_intensity ? `Intensity: ${settings.default_intensity}` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(' · ') : 'No defaults set yet.';
}

function SpaceCard({
  space,
  jobs,
  onChanged,
}: {
  space: Space;
  jobs: JobOption[];
  onChanged: () => void;
}) {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [attachRunId, setAttachRunId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(space.name);
  const [editDescription, setEditDescription] = useState(space.description ?? '');
  const [editStack, setEditStack] = useState(space.settings.stack ?? '');
  const [editEnvironment, setEditEnvironment] = useState(space.settings.environment ?? '');
  const [editModel, setEditModel] = useState(space.settings.default_model ?? '');
  const [editIntensity, setEditIntensity] = useState(space.settings.default_intensity ?? '');

  const loadItems = useCallback(async () => {
    try {
      const res = await fetch(`/api/apps/invicta/library?spaceId=${space.id}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('library');
      const data = (await res.json()) as { items?: LibraryItem[] };
      setItems(data.items ?? []);
    } catch {
      setItems([]);
    }
  }, [space.id]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const runGroups = new Map<string, { runGoal: string | null; items: LibraryItem[] }>();
  for (const item of items ?? []) {
    if (!item.runId) continue;
    const group = runGroups.get(item.runId) ?? { runGoal: item.runGoal, items: [] };
    group.items.push(item);
    runGroups.set(item.runId, group);
  }
  const attachedRunIds = [...runGroups.keys()];

  async function attachRun() {
    if (!attachRunId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/spaces/${space.id}/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: attachRunId }),
      });
      if (!res.ok) throw new Error('attach');
      setAttachRunId('');
      await loadItems();
      onChanged();
    } catch {
      setError('That run could not be attached. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  async function detachRun(runId: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/spaces/${space.id}/runs`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId }),
      });
      if (!res.ok) throw new Error('detach');
      await loadItems();
      onChanged();
    } catch {
      setError('That run could not be detached. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    if (!editName.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/spaces/${space.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName.trim(),
          description: editDescription.trim() || null,
          settings: {
            stack: editStack.trim() || null,
            environment: editEnvironment.trim() || null,
            default_model: editModel.trim() || null,
            default_intensity: editIntensity.trim() || null,
          },
        }),
      });
      if (!res.ok) throw new Error('save');
      setEditing(false);
      onChanged();
    } catch {
      setError('Your changes could not be saved. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  async function archiveSpace() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/spaces/${space.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('archive');
      onChanged();
    } catch {
      setError('This space could not be archived. Try again in a moment.');
      setBusy(false);
    }
  }

  return (
    <li className="rounded-2xl border border-neutral-200 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-neutral-900">{space.name}</h3>
          {space.description && <p className="mt-1 text-sm text-neutral-600">{space.description}</p>}
        </div>
        <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium text-neutral-800">
          {space.runCount} run{space.runCount === 1 ? '' : 's'}
        </span>
      </div>
      <p className="mt-2 text-sm text-neutral-600">{settingsSummary(space.settings)}</p>
      <p className="mt-1 text-xs text-neutral-500">Created {formatDate(space.created_at)}</p>

      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}

      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-medium text-neutral-900 underline">
          Deliverables by run ({attachedRunIds.length})
        </summary>
        {items === null ? (
          <p className="mt-2 text-sm text-neutral-600">Loading deliverables…</p>
        ) : attachedRunIds.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-600">
            No runs have left deliverables in this space yet. Attach a run below, or direct a job into this space
            from Chat.
          </p>
        ) : (
          <ul className="mt-2 space-y-3">
            {[...runGroups.entries()].map(([runId, group]) => (
              <li key={runId} className="rounded-lg bg-neutral-50 px-3 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-medium text-neutral-900">
                    {group.runGoal ?? 'Run'}{' '}
                    <span className="font-mono text-xs font-normal text-neutral-500">{shortId(runId)}</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => void detachRun(runId)}
                    disabled={busy}
                    className="text-xs font-semibold text-neutral-900 underline disabled:opacity-50"
                  >
                    Detach run
                  </button>
                </div>
                <ul className="mt-1 space-y-0.5 text-sm text-neutral-700">
                  {group.items.map((item) => (
                    <li key={item.id}>
                      {item.uri ? (
                        <a href={item.uri} target="_blank" rel="noreferrer" className="underline">
                          {item.name}
                        </a>
                      ) : (
                        item.name
                      )}{' '}
                      <span className="text-xs text-neutral-500">
                        {item.kind === 'preview' ? 'Preview' : (item.artifactType ?? 'Artifact')} · {item.status}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </details>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-52 flex-1">
          <label htmlFor={`invicta-space-attach-${space.id}`} className="text-sm font-medium text-neutral-900">
            Attach one of your jobs
          </label>
          <select
            id={`invicta-space-attach-${space.id}`}
            value={attachRunId}
            onChange={(event) => setAttachRunId(event.target.value)}
            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
          >
            <option value="">Choose a job…</option>
            {jobs
              .filter((job) => !attachedRunIds.includes(job.id))
              .map((job) => (
                <option key={job.id} value={job.id}>
                  {job.goal} ({job.status})
                </option>
              ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => void attachRun()}
          disabled={busy || !attachRunId}
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Attach
        </button>
      </div>

      {editing ? (
        <form onSubmit={saveSettings} className="mt-4 space-y-3 rounded-xl bg-neutral-50 p-3">
          <div>
            <label htmlFor={`invicta-space-name-${space.id}`} className="text-sm font-medium text-neutral-900">
              Name
            </label>
            <input
              id={`invicta-space-name-${space.id}`}
              type="text"
              value={editName}
              onChange={(event) => setEditName(event.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor={`invicta-space-desc-${space.id}`} className="text-sm font-medium text-neutral-900">
              Description
            </label>
            <input
              id={`invicta-space-desc-${space.id}`}
              type="text"
              value={editDescription}
              onChange={(event) => setEditDescription(event.target.value)}
              className={inputClass}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`invicta-space-stack-${space.id}`} className="text-sm font-medium text-neutral-900">
                Stack
              </label>
              <input
                id={`invicta-space-stack-${space.id}`}
                type="text"
                value={editStack}
                onChange={(event) => setEditStack(event.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor={`invicta-space-env-${space.id}`} className="text-sm font-medium text-neutral-900">
                Environment
              </label>
              <input
                id={`invicta-space-env-${space.id}`}
                type="text"
                value={editEnvironment}
                onChange={(event) => setEditEnvironment(event.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor={`invicta-space-model-${space.id}`} className="text-sm font-medium text-neutral-900">
                Default model
              </label>
              <input
                id={`invicta-space-model-${space.id}`}
                type="text"
                value={editModel}
                onChange={(event) => setEditModel(event.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor={`invicta-space-intensity-${space.id}`} className="text-sm font-medium text-neutral-900">
                Default intensity
              </label>
              <input
                id={`invicta-space-intensity-${space.id}`}
                type="text"
                value={editIntensity}
                onChange={(event) => setEditIntensity(event.target.value)}
                className={inputClass}
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || !editName.trim()}
              className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save changes'}
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={busy}
              className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setEditName(space.name);
              setEditDescription(space.description ?? '');
              setEditStack(space.settings.stack ?? '');
              setEditEnvironment(space.settings.environment ?? '');
              setEditModel(space.settings.default_model ?? '');
              setEditIntensity(space.settings.default_intensity ?? '');
              setEditing(true);
            }}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900"
          >
            Edit settings
          </button>
          <button
            type="button"
            onClick={() => void archiveSpace()}
            disabled={busy}
            className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-red-800 disabled:opacity-50"
          >
            Archive space
          </button>
        </div>
      )}
    </li>
  );
}

export function InvictaSpaces() {
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [jobs, setJobs] = useState<JobOption[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [stack, setStack] = useState('');
  const [environment, setEnvironment] = useState('');
  const [model, setModel] = useState('');
  const [intensity, setIntensity] = useState('');
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadSpaces = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/spaces', { cache: 'no-store' });
      if (!res.ok) throw new Error('spaces');
      const data = (await res.json()) as { spaces?: Space[] };
      setSpaces((data.spaces ?? []).filter((space) => !space.archived_at));
      setLoadError(null);
    } catch {
      setLoadError('Your spaces could not be loaded. Try again in a moment.');
    } finally {
      setLoaded(true);
    }
  }, []);

  const loadJobs = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/jobs', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { jobs?: JobOption[] };
      setJobs(data.jobs ?? []);
    } catch {
      // Attach controls are supplementary; spaces still render.
    }
  }, []);

  useEffect(() => {
    void loadSpaces();
    void loadJobs();
  }, [loadSpaces, loadJobs]);

  const reload = useCallback(() => {
    void loadSpaces();
    void loadJobs();
  }, [loadSpaces, loadJobs]);

  async function createSpace(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch('/api/apps/invicta/spaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          ...(description.trim() ? { description: description.trim() } : {}),
          settings: {
            stack: stack.trim() || null,
            environment: environment.trim() || null,
            default_model: model.trim() || null,
            default_intensity: intensity.trim() || null,
          },
        }),
      });
      if (!res.ok) throw new Error('create');
      setName('');
      setDescription('');
      setStack('');
      setEnvironment('');
      setModel('');
      setIntensity('');
      setFormOpen(false);
      await loadSpaces();
    } catch {
      setCreateError('This space could not be created. Try again in a moment.');
    } finally {
      setCreating(false);
    }
  }

  const queryText = query.trim().toLowerCase();
  const visibleSpaces = spaces.filter(
    (space) => !queryText || `${space.name} ${space.description ?? ''}`.toLowerCase().includes(queryText),
  );

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-neutral-900">Spaces</h2>
        <button
          type="button"
          onClick={() => setFormOpen(!formOpen)}
          aria-expanded={formOpen}
          className="shrink-0 rounded-full bg-neutral-900 px-4 py-2 text-sm font-semibold text-white"
        >
          + Create
        </button>
      </div>
      <p className="mt-1 text-sm text-neutral-600">
        A space is a folder for a body of work — its job threads, files, and deliverables, with the defaults the
        studio plans against.
      </p>
      <label htmlFor="invicta-spaces-search" className="sr-only">
        Search spaces
      </label>
      <input
        id="invicta-spaces-search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search spaces…"
        className="mt-4 w-full rounded-full border border-neutral-300 px-4 py-2.5 text-base text-neutral-900 focus:border-neutral-900 focus:outline-none"
      />

      {formOpen && (
      <form onSubmit={createSpace} className="mt-4 rounded-2xl border border-neutral-200 p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-neutral-900">New space</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="invicta-space-new-name" className="text-sm font-medium text-neutral-900">
              Name
            </label>
            <input
              id="invicta-space-new-name"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Spring promotion site"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="invicta-space-new-desc" className="text-sm font-medium text-neutral-900">
              Description
            </label>
            <input
              id="invicta-space-new-desc"
              type="text"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="invicta-space-new-stack" className="text-sm font-medium text-neutral-900">
              Stack
            </label>
            <input
              id="invicta-space-new-stack"
              type="text"
              value={stack}
              onChange={(event) => setStack(event.target.value)}
              placeholder="e.g. Next.js + Supabase"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="invicta-space-new-env" className="text-sm font-medium text-neutral-900">
              Environment
            </label>
            <input
              id="invicta-space-new-env"
              type="text"
              value={environment}
              onChange={(event) => setEnvironment(event.target.value)}
              placeholder="e.g. production"
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="invicta-space-new-model" className="text-sm font-medium text-neutral-900">
              Default model
            </label>
            <input
              id="invicta-space-new-model"
              type="text"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="invicta-space-new-intensity" className="text-sm font-medium text-neutral-900">
              Default intensity
            </label>
            <input
              id="invicta-space-new-intensity"
              type="text"
              value={intensity}
              onChange={(event) => setIntensity(event.target.value)}
              placeholder="e.g. standard"
              className={inputClass}
            />
          </div>
        </div>
        {createError && (
          <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            {createError}
          </p>
        )}
        <button
          type="submit"
          disabled={creating || !name.trim()}
          className="mt-3 rounded-lg bg-neutral-900 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50"
        >
          {creating ? 'Creating…' : 'Create space'}
        </button>
      </form>
      )}

      {loadError && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {loadError}
        </p>
      )}

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your spaces…</p>
      ) : spaces.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">No spaces yet. Create your first space with + Create.</p>
      ) : visibleSpaces.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">No spaces match “{query.trim()}”.</p>
      ) : (
        <ul className="mt-4 divide-y divide-neutral-100">
          {visibleSpaces.map((space) => (
            <li key={space.id}>
              <button
                type="button"
                onClick={() => setExpandedId(expandedId === space.id ? null : space.id)}
                aria-expanded={expandedId === space.id}
                className="flex w-full items-baseline justify-between gap-3 py-3.5 text-left"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[15px] font-semibold text-neutral-900">{space.name}</span>
                  <span className="block truncate text-xs text-neutral-500">
                    {space.runCount} job{space.runCount === 1 ? '' : 's'} · {settingsSummary(space.settings)}
                  </span>
                </span>
                <span className="shrink-0 text-xs font-medium text-neutral-400">
                  {formatDate(space.updated_at)}
                </span>
              </button>
              {expandedId === space.id && (
                <div className="pb-4">
                  <SpaceCard space={space} jobs={jobs} onChanged={reload} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
