'use client';

import { useState } from 'react';
import { CheckCircle2, DollarSign, Loader2 } from 'lucide-react';

export default function MarkEarningPaidButton({
  entryId,
  amountLabel,
  studentName,
}: {
  entryId: string;
  amountLabel: string;
  studentName: string;
}) {
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleMarkPaid() {
    if (
      !confirm(
        `Mark this earning paid?\n\n${studentName} — ${amountLabel}\n\nThis records that the operator has been paid for this entry. It does not move money; pay through QuickBooks/PayPal as usual, then mark it here.`,
      )
    )
      return;
    setState('loading');
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/admin/hub-operator/earnings/${entryId}/paid`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setState('error');
        setErrorMsg((data as { error?: string }).error ?? 'Could not mark paid');
        return;
      }
      setState('done');
      setTimeout(() => window.location.reload(), 1000);
    } catch {
      setState('error');
      setErrorMsg('Network error — try again');
    }
  }

  if (state === 'done') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600">
        <CheckCircle2 className="h-3.5 w-3.5" /> Marked paid
      </span>
    );
  }
  if (state === 'error') {
    return (
      <span className="flex flex-col gap-1">
        <span className="text-xs text-red-600">{errorMsg}</span>
        <button onClick={() => setState('idle')} className="text-left text-xs text-slate-500 underline">
          Retry
        </button>
      </span>
    );
  }
  return (
    <button
      onClick={handleMarkPaid}
      disabled={state === 'loading'}
      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
    >
      {state === 'loading' ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <DollarSign className="h-3 w-3" />
      )}
      Mark paid
    </button>
  );
}
