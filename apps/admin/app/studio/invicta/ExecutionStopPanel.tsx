'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * The emergency stop panel (Dec 29, 2026; Kojiro G5/K18).
 *
 * Renders the execution_controls table as the owner's switch:
 * one row per scope (global / invicta / paris) with its live
 * state, the operator note and who last touched it, and an
 * engage / release button per scope. All state comes from
 * /api/admin/execution-stop — the table is the truth; this panel
 * is a read model with a switch, never a second record.
 *
 * Copy on the panel states the semantics where the owner acts:
 * a stop is a pause (queued work waits, nothing is charged,
 * failed, or refunded by the stop), never a failure.
 */

type ControlRow = {
  scope: string;
  stopped: boolean;
  reason: string | null;
  updated_by: string | null;
  updated_at: string;
};

const SCOPE_LABELS: Record<string, { title: string; detail: string }> = {
  global: {
    title: 'Global — everything',
    detail: 'Stops every execution path that consults the control: Invicta jobs and, once its claim seam is wired, PARIS repairs.',
  },
  invicta: {
    title: 'Invicta job execution',
    detail: 'Refuses new Invicta job admissions before any credit moves, and holds the studio-step drain from starting new steps. Queued jobs wait and resume on release.',
  },
  paris: {
    title: 'PARIS repairs',
    detail: 'The control row for the PARIS claim path. The receipt lane wires the claim seam to this row; until then this switch records intent only.',
  },
};

export default function ExecutionStopPanel() {
  const [controls, setControls] = useState<ControlRow[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/execution-stop');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { controls: ControlRow[] };
      setControls(body.controls);
      setError(null);
    } catch {
      setError('Execution control state could not be loaded. The stops themselves are unchanged.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = useCallback(
    async (row: ControlRow) => {
      setBusy(row.scope);
      try {
        const res = await fetch('/api/admin/execution-stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scope: row.scope,
            stopped: !row.stopped,
            reason: !row.stopped ? (notes[row.scope] ?? '') : null,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { controls: ControlRow[] };
        setControls(body.controls);
        setError(null);
      } catch {
        setError('The stop could not be changed. Its previous state still stands.');
      } finally {
        setBusy(null);
      }
    },
    [notes],
  );

  return (
    <section className="mb-6 rounded-3xl border border-red-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-black text-slate-950">Emergency stop</h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
        Engaging a stop is a pause, never a failure: new work is refused before any credit moves,
        a step already running finishes its current operation, queued work waits untouched, and
        releasing the stop resumes execution on the next pass. Nothing is settled, failed, or
        refunded by a stop.
      </p>
      {error ? (
        <p className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800">{error}</p>
      ) : null}
      <div className="mt-4 space-y-3">
        {(controls ?? []).map((row) => {
          const label = SCOPE_LABELS[row.scope] ?? { title: row.scope, detail: '' };
          return (
            <div
              key={row.scope}
              className={`flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 ${
                row.stopped ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="min-w-[220px] flex-1">
                <p className="text-sm font-black text-slate-950">{label.title}</p>
                <p className="mt-0.5 text-xs leading-5 text-slate-600">{label.detail}</p>
                <p className="mt-1 text-xs font-semibold text-slate-500">
                  {row.stopped
                    ? `STOPPED${row.reason ? ` — ${row.reason}` : ''} · by ${row.updated_by ?? '—'} · ${new Date(row.updated_at).toLocaleString()}`
                    : `Running · last changed by ${row.updated_by ?? '—'} · ${new Date(row.updated_at).toLocaleString()}`}
                </p>
              </div>
              {!row.stopped ? (
                <input
                  type="text"
                  value={notes[row.scope] ?? ''}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [row.scope]: e.target.value }))}
                  placeholder="Reason (optional)"
                  className="w-52 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              ) : null}
              <button
                type="button"
                disabled={busy === row.scope}
                onClick={() => void toggle(row)}
                className={`rounded-xl px-4 py-2.5 text-sm font-black text-white disabled:opacity-50 ${
                  row.stopped ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-red-600 hover:bg-red-500'
                }`}
              >
                {busy === row.scope ? 'Working…' : row.stopped ? 'Release — resume execution' : 'Engage stop'}
              </button>
            </div>
          );
        })}
        {controls === null && !error ? <p className="text-sm text-slate-500">Loading stop state…</p> : null}
      </div>
    </section>
  );
}
