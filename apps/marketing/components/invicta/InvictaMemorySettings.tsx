'use client';

import { useCallback, useEffect, useState } from 'react';

type MemoryKind = 'fact' | 'preference' | 'project' | 'instruction';

type Memory = {
  id: string;
  kind: MemoryKind;
  title: string;
  body: string;
  pinned: boolean;
  source: 'customer' | 'assistant';
  created_at: string;
  updated_at: string;
};

const KIND_LABELS: Record<MemoryKind, string> = {
  fact: 'Fact',
  preference: 'Preference',
  project: 'Project',
  instruction: 'Standing instruction',
};

const inputClass =
  'mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none';

export function InvictaMemorySettings() {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [kind, setKind] = useState<MemoryKind>('fact');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/memory', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'load');
      setMemories(data.memories ?? []);
      setError(null);
    } catch {
      setError('Your memory could not be loaded. Try again in a moment.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetForm() {
    setEditingId(null);
    setKind('fact');
    setTitle('');
    setBody('');
    setPinned(false);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(editingId ? `/api/apps/invicta/memory/${editingId}` : '/api/apps/invicta/memory', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, title, body, pinned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data?.error === 'string' ? data.error : 'That memory could not be saved.');
        return;
      }
      setNotice(editingId ? 'Memory updated.' : 'Memory saved — Invicta can use it in future sessions.');
      resetForm();
      await load();
    } catch {
      setError('That memory could not be saved. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function togglePinned(memory: Memory) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/memory/${memory.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned: !memory.pinned }),
      });
      if (!res.ok) throw new Error('pin');
      await load();
    } catch {
      setError('That memory could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(memory: Memory) {
    if (!window.confirm(`Forget “${memory.title}” completely?`)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/memory/${memory.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('delete');
      if (editingId === memory.id) resetForm();
      setNotice('Memory forgotten.');
      await load();
    } catch {
      setError('That memory could not be deleted.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-3 rounded-2xl border border-neutral-200 p-4 sm:p-5" aria-label="Memory">
      <h4 className="text-base font-semibold text-neutral-900">What Invicta remembers about you</h4>
      <p className="mt-1 text-sm text-neutral-600">
        Teach Invicta facts, preferences, projects, and standing instructions once. They stay yours, are used only
        under your “Use my memory” permission, and every use is recorded.
      </p>

      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>
      )}
      {notice && (
        <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>
      )}

      <form onSubmit={submit} className="mt-4 grid gap-3">
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <div>
            <label htmlFor="invicta-memory-kind" className="text-sm font-medium text-neutral-900">Kind</label>
            <select id="invicta-memory-kind" value={kind} onChange={(event) => setKind(event.target.value as MemoryKind)} className={inputClass}>
              {Object.entries(KIND_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="invicta-memory-title" className="text-sm font-medium text-neutral-900">Title</label>
            <input id="invicta-memory-title" value={title} onChange={(event) => setTitle(event.target.value)} className={inputClass} maxLength={200} required />
          </div>
        </div>
        <div>
          <label htmlFor="invicta-memory-body" className="text-sm font-medium text-neutral-900">What should Invicta remember?</label>
          <textarea id="invicta-memory-body" value={body} onChange={(event) => setBody(event.target.value)} className={inputClass} rows={3} maxLength={4000} required />
        </div>
        <label className="flex items-center gap-2 text-sm text-neutral-800">
          <input type="checkbox" checked={pinned} onChange={(event) => setPinned(event.target.checked)} />
          Pin this — bring it into context first
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {busy ? 'Saving…' : editingId ? 'Save changes' : 'Teach Invicta'}
          </button>
          {editingId && (
            <button type="button" onClick={resetForm} className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold text-neutral-900">
              Cancel edit
            </button>
          )}
        </div>
      </form>

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your memory…</p>
      ) : memories.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">Nothing remembered yet. Add the first thing above.</p>
      ) : (
        <ul className="mt-5 divide-y divide-neutral-100">
          {memories.map((memory) => (
            <li key={memory.id} className="py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-700">{KIND_LABELS[memory.kind]}</span>
                {memory.pinned && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">Pinned</span>}
                <span className="text-xs text-neutral-500">{memory.source === 'customer' ? 'Taught by you' : 'Noted by Invicta'}</span>
              </div>
              <p className="mt-1 text-sm font-semibold text-neutral-900">{memory.title}</p>
              <p className="mt-0.5 whitespace-pre-wrap text-sm text-neutral-600">{memory.body}</p>
              <div className="mt-2 flex flex-wrap gap-3 text-sm font-semibold">
                <button type="button" disabled={busy} onClick={() => { setEditingId(memory.id); setKind(memory.kind); setTitle(memory.title); setBody(memory.body); setPinned(memory.pinned); }} className="text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4 disabled:opacity-50">Edit</button>
                <button type="button" disabled={busy} onClick={() => void togglePinned(memory)} className="text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4 disabled:opacity-50">{memory.pinned ? 'Unpin' : 'Pin'}</button>
                <button type="button" disabled={busy} onClick={() => void remove(memory)} className="text-red-700 underline underline-offset-4 disabled:opacity-50">Forget</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
