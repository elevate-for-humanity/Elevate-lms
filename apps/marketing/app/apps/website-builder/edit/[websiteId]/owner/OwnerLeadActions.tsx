'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

const STATUSES = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'done', label: 'Done' },
] as const;

export function OwnerLeadActions({
  websiteId,
  leadId,
  status,
}: {
  websiteId: string;
  leadId: string;
  status: string | null;
}) {
  const router = useRouter();
  const [current, setCurrent] = useState((status || 'new').toLowerCase());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promoting, setPromoting] = useState(false);
  const [promoteNote, setPromoteNote] = useState<string | null>(null);

  async function update(next: string) {
    if (next === current || saving) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/tenant-sites/lead-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ websiteId, leadId, status: next }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || 'Could not save. Try again.');
      }
      setCurrent(next);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  async function promote() {
    if (promoting) return;
    setPromoting(true);
    setError(null);
    setPromoteNote(null);
    try {
      const response = await fetch('/api/tenant-sites/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ websiteId, leadId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not save as contact. Try again.');
      setPromoteNote(body.deduped ? 'Already in your contacts' : 'Saved to your contacts');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save as contact. Try again.');
    } finally {
      setPromoting(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {STATUSES.map((option) => (
          <button
            key={option.value}
            type="button"
            disabled={saving}
            onClick={() => update(option.value)}
            className={
              current === option.value
                ? 'rounded-lg bg-slate-950 px-3 py-1.5 text-xs font-bold text-white'
                : 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50'
            }
          >
            {option.label}
          </button>
        ))}
      </div>
      {error ? <p className="mt-2 text-xs font-semibold text-red-700">{error}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={promoting}
          onClick={promote}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          {promoting ? 'Saving…' : 'Save as contact'}
        </button>
        {promoteNote ? <span className="text-xs font-semibold text-emerald-700">{promoteNote}</span> : null}
      </div>
    </div>
  );
}
