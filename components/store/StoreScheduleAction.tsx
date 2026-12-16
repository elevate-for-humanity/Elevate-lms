'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
export default function StoreScheduleAction({
  scheduleId,
  status = 'active',
}: {
  scheduleId: string;
  status?: string;
}) {
  const [confirming, setConfirming] = useState<'pause' | 'cancel' | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const router = useRouter();
  const act = async (action: 'pause' | 'resume' | 'cancel') => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/store/account/billing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scheduleId, action }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Could not update this subscription.');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update this subscription.');
      setBusy(false);
    }
  };
  return (
    <div className="mt-4">
      {confirming ? (
        <>
          <p className="text-sm">
            {confirming === 'pause'
              ? 'Pause future renewal invoices? Your current paid period remains available, and you can resume any time.'
              : 'Cancel future renewal invoices for this subscription? Your current paid period remains available.'}
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              disabled={busy}
              onClick={() => act(confirming)}
              className="rounded-lg bg-slate-950 px-4 py-3 text-sm font-bold text-white"
            >
              {busy ? 'Saving…' : confirming === 'pause' ? 'Confirm pause' : 'Confirm cancel'}
            </button>
            <button
              disabled={busy}
              onClick={() => setConfirming(null)}
              className="rounded-lg border px-4 py-3 text-sm font-bold"
            >
              Keep subscription
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap gap-3">
          {status === 'paused' ? (
            <button
              disabled={busy}
              onClick={() => act('resume')}
              className="rounded-lg border px-4 py-3 text-sm font-bold"
            >
              {busy ? 'Saving…' : 'Resume subscription'}
            </button>
          ) : (
            <button
              onClick={() => setConfirming('pause')}
              className="rounded-lg border px-4 py-3 text-sm font-bold"
            >
              Pause subscription
            </button>
          )}
          <button
            onClick={() => setConfirming('cancel')}
            className="rounded-lg border px-4 py-3 text-sm font-bold"
          >
            Cancel subscription
          </button>
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
