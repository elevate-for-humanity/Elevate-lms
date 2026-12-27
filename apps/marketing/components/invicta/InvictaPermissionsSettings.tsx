'use client';

import { useCallback, useEffect, useState } from 'react';

type PermissionMode = 'allow' | 'ask' | 'deny';

type PermissionAction = {
  key: string;
  label: string;
  description: string;
  defaultMode: PermissionMode;
  mode: PermissionMode;
};

const MODE_LABELS: Record<PermissionMode, string> = {
  allow: 'Allow',
  ask: 'Ask me first',
  deny: 'Never',
};

export function InvictaPermissionsSettings() {
  const [actions, setActions] = useState<PermissionAction[]>([]);
  const [modes, setModes] = useState<Record<string, PermissionMode>>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/permissions', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'load');
      const nextActions = (data.actions ?? []) as PermissionAction[];
      setActions(nextActions);
      setModes(Object.fromEntries(nextActions.map((action) => [action.key, action.mode])));
      setError(null);
    } catch {
      setError('Your permissions could not be loaded. Try again in a moment.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/apps/invicta/permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(modes),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data?.error === 'string' ? data.error : 'Your permissions could not be saved.');
        return;
      }
      const saved = (data.permissions ?? {}) as Record<string, PermissionMode>;
      setModes(saved);
      setNotice('Permissions saved. Invicta checks them before the actions they govern.');
    } catch {
      setError('Your permissions could not be saved. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-3 rounded-2xl border border-neutral-200 p-4 sm:p-5" aria-label="Permissions">
      <h4 className="text-base font-semibold text-neutral-900">What Invicta may do</h4>
      <p className="mt-1 text-sm text-neutral-600">
        Your rules, checked at the door each action passes through — not a promise buried in a policy. “Ask me
        first” means the action pauses for your confirmation; a schedule that cannot ask you does not proceed.
      </p>

      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>
      )}
      {notice && (
        <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>
      )}

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your permissions…</p>
      ) : (
        <form onSubmit={save} className="mt-4">
          <div className="divide-y divide-neutral-100">
            {actions.map((action) => (
              <div key={action.key} className="grid gap-2 py-3 sm:grid-cols-[1fr_180px] sm:items-center">
                <div>
                  <label htmlFor={`invicta-permission-${action.key}`} className="text-sm font-semibold text-neutral-900">
                    {action.label}
                  </label>
                  <p className="mt-0.5 text-sm text-neutral-600">{action.description}</p>
                  <p className="mt-0.5 text-xs text-neutral-500">Default: {MODE_LABELS[action.defaultMode]}</p>
                </div>
                <select
                  id={`invicta-permission-${action.key}`}
                  value={modes[action.key] ?? action.defaultMode}
                  onChange={(event) => setModes((current) => ({ ...current, [action.key]: event.target.value as PermissionMode }))}
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none"
                >
                  {Object.entries(MODE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <button type="submit" disabled={busy} className="mt-3 rounded-lg bg-neutral-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
            {busy ? 'Saving…' : 'Save permissions'}
          </button>
        </form>
      )}
    </section>
  );
}
