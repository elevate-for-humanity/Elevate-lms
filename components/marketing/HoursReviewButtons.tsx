'use client';

/** Approve/reject for a real ojt_hours_log entry (shell audit M3). */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle, XCircle } from 'lucide-react';

export function HoursReviewButtons({ entryId }: { entryId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function decide(action: 'approve' | 'reject') {
    setBusy(action);
    setError('');
    try {
      const res = await fetch(`/api/case-manager/hours/${entryId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || 'The decision was not saved. Please try again.');
        return;
      }
      router.refresh();
    } catch {
      setError('The decision was not saved. Check your connection and try again.');
    } finally {
      setBusy('');
    }
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={busy !== ''}
          onClick={() => decide('approve')}
          className="flex items-center gap-1 px-4 py-2 bg-green-100 text-green-700 rounded-xl text-sm font-medium hover:bg-green-200 disabled:opacity-60"
        >
          <CheckCircle className="w-4 h-4" /> {busy === 'approve' ? 'Approving…' : 'Approve'}
        </button>
        <button
          type="button"
          disabled={busy !== ''}
          onClick={() => decide('reject')}
          className="flex items-center gap-1 px-4 py-2 bg-red-100 text-red-700 rounded-xl text-sm font-medium hover:bg-red-200 disabled:opacity-60"
        >
          <XCircle className="w-4 h-4" /> {busy === 'reject' ? 'Rejecting…' : 'Reject'}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  );
}
