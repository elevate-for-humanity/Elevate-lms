'use client';

import { useState } from 'react';
import { ExternalLink } from 'lucide-react';

export function OpenLearnerPortalButton({ studentId, label = 'Open learner portal' }: { studentId: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function openPortal() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/admin/impersonate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target_user_id: studentId, reason: 'Admin learner portal review' }),
      });
      const result = await response.json();
      if (!response.ok || !result.preview_url || !result.preview_handoff) {
        throw new Error(result.error || 'Could not open learner portal');
      }
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = result.preview_url;
      form.target = '_blank';
      form.rel = 'noopener noreferrer';
      const handoff = document.createElement('input');
      handoff.type = 'hidden';
      handoff.name = 'handoff';
      handoff.value = result.preview_handoff;
      form.appendChild(handoff);
      document.body.appendChild(form);
      form.submit();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not open learner portal');
    } finally {
      setBusy(false);
    }
  }
  return <div className="flex flex-col items-end gap-1"><button type="button" onClick={openPortal} disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-black text-white hover:bg-blue-800 disabled:opacity-60"><ExternalLink className="h-4 w-4" />{busy ? 'Opening…' : label}</button>{error ? <p className="max-w-64 text-right text-xs font-semibold text-rose-700">{error}</p> : null}</div>;
}
