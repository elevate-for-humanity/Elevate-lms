'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function ApprovePaidInferenceButton({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'working' | 'error'>('idle');
  const [error, setError] = useState('');

  async function approve() {
    setState('working');
    setError('');
    try {
      const res = await fetch(`/api/admin/paid-inference/${requestId}/approve`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Approval failed (HTTP ${res.status})`);
      router.refresh();
    } catch (e) {
      setState('error');
      setError(e instanceof Error ? e.message : 'Approval failed');
    }
  }

  return (
    <span className="inline-flex items-center gap-3">
      <button
        type="button"
        onClick={approve}
        disabled={state === 'working'}
        className="inline-flex min-h-11 items-center rounded-xl bg-blue-800 px-5 py-2.5 font-semibold text-white hover:bg-blue-900 disabled:opacity-60"
      >
        {state === 'working' ? 'Approving…' : 'Approve'}
      </button>
      {state === 'error' && <span role="alert" className="text-sm font-medium text-red-700">{error}</span>}
    </span>
  );
}
