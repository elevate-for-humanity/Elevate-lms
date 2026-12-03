'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function AuthorizationActions({
  id,
  status,
  hasDocument,
  hasSchedule,
}: {
  id: string;
  status: string;
  hasDocument: boolean;
  hasSchedule: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function viewDocument() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/admin/billing/authorizations/${id}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.url) {
        setError(body.error || 'The signed release could not be opened.');
        setBusy(false);
        return;
      }
      window.open(body.url, '_blank', 'noopener,noreferrer');
    } catch {
      setError('The signed release could not be opened. Please retry.');
    } finally {
      setBusy(false);
    }
  }
  async function review(action: 'approve' | 'reject') {
    const reason =
      action === 'reject' ? window.prompt('Why does this document need correction?') : null;
    if (action === 'reject' && !reason) return;
    setBusy(true);
    setError('');
    try {
    const response = await fetch(`/api/admin/billing/authorizations/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(action === 'approve' ? { action } : { action, reason }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(body.error || 'Review failed.');
      setBusy(false);
      return;
    }
    router.refresh();
    } catch { setError('The review could not be saved. Please retry.'); }
    finally { setBusy(false); }
  }
  if (!hasDocument || status === 'requested')
    return <span className="text-xs font-semibold text-amber-700">Signed release required</span>;
  if (status === 'approved')
    return (
      <span className="text-xs font-semibold text-emerald-700">Release reviewed — provider approval still required</span>
    );
  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <button
          disabled={busy}
          onClick={() => void viewDocument()}
          className="rounded-lg bg-slate-700 px-3 py-2 text-xs font-black text-white"
        >
          View release
        </button>
        <button
          disabled={busy}
          onClick={() => void review('approve')}
          className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-black text-white"
        >
          Approve
        </button>
        <button
          disabled={busy}
          onClick={() => void review('reject')}
          className="rounded-lg bg-red-700 px-3 py-2 text-xs font-black text-white"
        >
          Reject
        </button>
      </div>
      {!hasSchedule ? (
        <p className="text-xs text-slate-500">
          No schedule linked — approving will link the learner&apos;s matching schedule
          automatically, or fail if none matches.
        </p>
      ) : null}
      {error ? <p className="text-xs font-bold text-red-700">{error}</p> : null}
    </div>
  );
}
