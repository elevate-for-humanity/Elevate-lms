'use client';

import { useState } from 'react';
import { Check, Link2 } from 'lucide-react';

export function CopyPartnerUploadLinkButton({ partnerId }: { partnerId: string }) {
  const [state, setState] = useState<'idle' | 'working' | 'copied' | 'error'>('idle');

  async function copy() {
    setState('working');
    try {
      const response = await fetch(`/api/admin/partners/${partnerId}/upload-link`, {
        method: 'POST',
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result?.url) throw new Error(result?.error || 'Failed');
      await navigator.clipboard.writeText(result.url);
      setState('copied');
      window.setTimeout(() => setState('idle'), 2500);
    } catch {
      setState('error');
      window.setTimeout(() => setState('idle'), 2500);
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      disabled={state === 'working'}
      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
    >
      {state === 'copied' ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
      {state === 'working'
        ? 'Getting link…'
        : state === 'copied'
          ? 'Link copied'
          : state === 'error'
            ? 'Try again'
            : 'Copy upload link'}
    </button>
  );
}
