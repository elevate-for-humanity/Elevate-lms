'use client';

import { useCallback, useEffect, useState } from 'react';

type VaultKind = 'login' | 'api_key' | 'note';

type VaultItem = {
  id: string;
  label: string;
  kind: VaultKind;
  usernameHint: string | null;
  lastUsedAt: string | null;
  created_at: string;
  updated_at: string;
};

type VaultPayload = {
  username?: string;
  secret: string;
  note?: string;
};

const KIND_LABELS: Record<VaultKind, string> = {
  login: 'Login',
  api_key: 'API key',
  note: 'Secure note',
};

const inputClass =
  'mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none';

function formatDate(value: string | null): string {
  if (!value) return 'never';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

export function InvictaVaultSettings() {
  const [items, setItems] = useState<VaultItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<VaultKind>('login');
  const [username, setUsername] = useState('');
  const [secret, setSecret] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<{ id: string; payload: VaultPayload } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/apps/invicta/vault', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'load');
      setItems(data.items ?? []);
      setError(null);
    } catch {
      setError('Your vault could not be loaded. Try again in a moment.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/apps/invicta/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, kind, username, secret, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data?.message === 'string' ? data.message : typeof data?.error === 'string' ? data.error : 'That item could not be saved.');
        return;
      }
      setLabel('');
      setUsername('');
      setSecret('');
      setNote('');
      setKind('login');
      setNotice('Saved to your vault. The list below never shows the secret itself.');
      await load();
    } catch {
      setError('That item could not be saved. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function reveal(item: VaultItem) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/vault/${item.id}/reveal`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data?.message === 'string' ? data.message : 'That item could not be revealed.');
        return;
      }
      setRevealed({ id: item.id, payload: data.payload as VaultPayload });
      await load();
    } catch {
      setError('That item could not be revealed. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(item: VaultItem) {
    if (!window.confirm(`Delete “${item.label}” from your vault? The sealed secret is destroyed with it.`)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/apps/invicta/vault/${item.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('delete');
      if (revealed?.id === item.id) setRevealed(null);
      setNotice('Vault item deleted.');
      await load();
    } catch {
      setError('That item could not be deleted.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-3 rounded-2xl border border-neutral-200 p-4 sm:p-5" aria-label="Vault">
      <h4 className="text-base font-semibold text-neutral-900">Your vault</h4>
      <p className="mt-1 text-sm text-neutral-600">
        Logins, keys, and secure notes, sealed to you alone. The list shows labels only — a secret leaves the vault
        only when you reveal it here, in your own session, and every reveal is recorded. A job can use a vault item
        only under your “Use my vault in jobs” permission.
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
            <label htmlFor="invicta-vault-kind" className="text-sm font-medium text-neutral-900">Kind</label>
            <select id="invicta-vault-kind" value={kind} onChange={(event) => setKind(event.target.value as VaultKind)} className={inputClass}>
              {Object.entries(KIND_LABELS).map(([value, labelText]) => (
                <option key={value} value={value}>{labelText}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="invicta-vault-label" className="text-sm font-medium text-neutral-900">Label</label>
            <input id="invicta-vault-label" value={label} onChange={(event) => setLabel(event.target.value)} className={inputClass} maxLength={120} required placeholder="e.g. Hosting account" />
          </div>
        </div>
        <div>
          <label htmlFor="invicta-vault-username" className="text-sm font-medium text-neutral-900">Username or account name (optional)</label>
          <input id="invicta-vault-username" value={username} onChange={(event) => setUsername(event.target.value)} className={inputClass} maxLength={320} autoComplete="off" />
        </div>
        <div>
          <label htmlFor="invicta-vault-secret" className="text-sm font-medium text-neutral-900">Password, key, or note content</label>
          <input id="invicta-vault-secret" type="password" value={secret} onChange={(event) => setSecret(event.target.value)} className={inputClass} maxLength={4096} required autoComplete="new-password" />
        </div>
        <div>
          <label htmlFor="invicta-vault-note" className="text-sm font-medium text-neutral-900">Note (optional)</label>
          <input id="invicta-vault-note" value={note} onChange={(event) => setNote(event.target.value)} className={inputClass} maxLength={2000} autoComplete="off" />
        </div>
        <div>
          <button type="submit" disabled={busy} className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {busy ? 'Saving…' : 'Seal it in my vault'}
          </button>
        </div>
      </form>

      {!loaded ? (
        <p className="mt-4 text-sm text-neutral-600">Loading your vault…</p>
      ) : items.length === 0 ? (
        <p className="mt-4 text-sm text-neutral-600">Your vault is empty. Add the first item above.</p>
      ) : (
        <ul className="mt-5 divide-y divide-neutral-100">
          {items.map((item) => (
            <li key={item.id} className="py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-700">{KIND_LABELS[item.kind]}</span>
                <span className="text-xs text-neutral-500">Last used: {formatDate(item.lastUsedAt)}</span>
              </div>
              <p className="mt-1 text-sm font-semibold text-neutral-900">{item.label}</p>
              {item.usernameHint && <p className="mt-0.5 text-sm text-neutral-600">{item.usernameHint}</p>}
              {revealed?.id === item.id && (
                <div className="mt-2 rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-900">
                  {revealed.payload.username && <p><span className="font-medium">Username:</span> {revealed.payload.username}</p>}
                  <p className="break-all"><span className="font-medium">Secret:</span> {revealed.payload.secret}</p>
                  {revealed.payload.note && <p><span className="font-medium">Note:</span> {revealed.payload.note}</p>}
                  <button type="button" onClick={() => setRevealed(null)} className="mt-1 font-semibold underline decoration-amber-500 decoration-2 underline-offset-4">Hide</button>
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-3 text-sm font-semibold">
                {revealed?.id !== item.id && (
                  <button type="button" disabled={busy} onClick={() => void reveal(item)} className="text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4 disabled:opacity-50">Reveal</button>
                )}
                <button type="button" disabled={busy} onClick={() => void remove(item)} className="text-red-700 underline underline-offset-4 disabled:opacity-50">Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
