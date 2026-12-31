'use client';

import { useState } from 'react';

const WORK_OBJECT_KINDS = ['job', 'course', 'student', 'repair', 'ticket', 'feature', 'lookup'] as const;

type LookupSource = { title: string; url: string };

/**
 * The sanctioned internal lookup door (owner addition, Dec 29, 2026): a
 * staff member reaches outside information for system work by filing the
 * lookup against a work object with a stated purpose. Posts to
 * /api/admin/internal-lookup, which logs the lookup on the internal-usage
 * ledger and returns refusals as visible notices.
 */
export function LizzyLookupPanel() {
  const [kind, setKind] = useState<string>('lookup');
  const [workObjectId, setWorkObjectId] = useState('');
  const [purpose, setPurpose] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState('');
  const [sources, setSources] = useState<LookupSource[]>([]);
  const [notice, setNotice] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setAnswer('');
    setSources([]);
    setNotice('');
    try {
      const res = await fetch('/api/admin/internal-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workObject: { kind, id: workObjectId.trim() },
          purpose: purpose.trim(),
          query: query.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice(body.error || `Lookup refused (HTTP ${res.status}).`);
        return;
      }
      setAnswer(body.answer ?? '');
      setSources(body.sources ?? []);
    } catch {
      setNotice('The lookup could not be completed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-full overflow-auto bg-slate-900 p-4 text-slate-100">
      <h2 className="font-bold">Internal lookup</h2>
      <p className="mt-1 text-sm text-slate-300">
        Look up outside information for system work. The lookup is filed against a work object with
        its purpose, and is logged on the internal-usage ledger.
      </p>
      <form onSubmit={submit} className="mt-4 space-y-3">
        <div className="flex flex-wrap gap-3">
          <label className="block text-sm font-semibold">
            Work object type
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value)}
              className="mt-1 block min-h-11 rounded-lg border border-slate-600 bg-slate-800 px-3 text-white"
            >
              {WORK_OBJECT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label className="block flex-1 text-sm font-semibold">
            Work object ID or reference
            <input
              required
              value={workObjectId}
              onChange={(e) => setWorkObjectId(e.target.value)}
              className="mt-1 block min-h-11 w-full rounded-lg border border-slate-600 bg-slate-800 px-3 text-white"
              placeholder="e.g. course slug, ticket id, job id"
            />
          </label>
        </div>
        <label className="block text-sm font-semibold">
          Purpose
          <input
            required
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            className="mt-1 block min-h-11 w-full rounded-lg border border-slate-600 bg-slate-800 px-3 text-white"
            placeholder="Why this lookup is needed for the work"
          />
        </label>
        <label className="block text-sm font-semibold">
          Lookup question
          <textarea
            required
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            rows={3}
            className="mt-1 block w-full rounded-lg border border-slate-600 bg-slate-800 p-3 text-white"
            placeholder="What do you need to find out?"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !workObjectId.trim() || !purpose.trim() || !query.trim()}
          className="inline-flex min-h-11 items-center rounded-xl bg-cyan-700 px-4 py-2 font-semibold text-white hover:bg-cyan-600 disabled:opacity-60"
        >
          {busy ? 'Looking up…' : 'Run lookup'}
        </button>
      </form>
      {notice && (
        <p role="alert" className="mt-4 rounded-lg border border-amber-500 bg-amber-950 p-3 text-sm text-amber-200">
          {notice}
        </p>
      )}
      {answer && (
        <div className="mt-4 rounded-lg border border-slate-600 bg-slate-800 p-4">
          <p className="whitespace-pre-wrap text-sm leading-6">{answer}</p>
          {sources.length > 0 && (
            <div className="mt-3 border-t border-slate-600 pt-3">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Sources</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                {sources.map((s, i) => (
                  <li key={i}>
                    <a href={s.url} target="_blank" rel="noreferrer" className="text-cyan-300 underline">
                      {s.title || s.url}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
