'use client';

import { useEffect, useRef, useState } from 'react';
import type { ElevateCouncilResult } from '@/lib/ai/elevate-council';

type Review = Pick<ElevateCouncilResult, 'contributors' | 'outcomes' | 'collaborationStatus' | 'model' | 'provider'> & {
  message: string;
  requestId: string;
};

const resultLabels: Record<Review['collaborationStatus'], string> = {
  complete: 'All reviewers contributed',
  partial: 'Partial review',
  'single-advisor': 'One reviewer contributed',
  unavailable: 'External review unavailable',
  'not-requested': 'PARIS review only',
};

function isOutcomeList(value: unknown): value is Review['outcomes'] {
  return Array.isArray(value) && value.every(item =>
    item && typeof item.provider === 'string' && typeof item.role === 'string' && typeof item.status === 'string');
}

function Participation({ outcomes }: { outcomes: Review['outcomes'] }) {
  return <ul aria-label="Reviewer participation" className="space-y-1">{outcomes.map(outcome => (
    <li key={outcome.provider}><strong>{outcome.provider}</strong> · {outcome.role} · {outcome.status.replaceAll('_', ' ')}</li>
  ))}</ul>;
}

type JobIdentity = { digest: string; id: string };
const retryKey = 'paris.council.last-job.v1';

async function identifyJob(brief: string, previous: JobIdentity | null): Promise<JobIdentity> {
  // A refresh can lose the response after work started. Retain only the identifier
  // and digest in this tab, never the brief or provider output.
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(brief));
  const digest = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
  if (previous?.digest === digest) return previous;
  try {
    const stored = JSON.parse(sessionStorage.getItem(retryKey) || 'null');
    if (stored?.digest === digest && typeof stored.id === 'string' && /^[0-9a-f-]{36}$/i.test(stored.id)) return stored;
  } catch { /* In-memory retries still work if storage is disabled. */ }
  const job = { digest, id: crypto.randomUUID() };
  try { sessionStorage.setItem(retryKey, JSON.stringify(job)); } catch { /* Tab storage is optional. */ }
  return job;
}

export default function ParisCouncilPanel({ expanded = false, onDraft }: { expanded?: boolean; onDraft: (text: string) => void }) {
  const [brief, setBrief] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState('');
  const [failedOutcomes, setFailedOutcomes] = useState<Review['outcomes']>([]);
  const [busy, setBusy] = useState(false);
  const [handedOff, setHandedOff] = useState(false);
  const identity = useRef<JobIdentity | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);

  async function reviewBrief() {
    if (active.current || !brief.trim()) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setReview(null);
    setFailedOutcomes([]);
    setHandedOff(false);
    try {
      const taskBrief = brief.trim();
      const job = await identifyJob(taskBrief, identity.current);
      identity.current = job;
      const response = await fetch('/api/admin/dev-studio/council', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'collaborative', taskBrief, requestId: job.id }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (data?.requestId === job.id && data.synthesisStatus === 'failed' && isOutcomeList(data.outcomes)) {
          setFailedOutcomes(data.outcomes);
        }
        throw new Error(data?.error || `Review unavailable (HTTP ${response.status}).`);
      }
      if (data?.requestId !== job.id || data.mode !== 'collaborative' || data.provider !== 'elevate' ||
          typeof data.message !== 'string' || !data.message.trim() || !Array.isArray(data.contributors) ||
          !isOutcomeList(data.outcomes) || !Object.prototype.hasOwnProperty.call(resultLabels, data.collaborationStatus)) {
        throw new Error('PARIS returned an incomplete review receipt.');
      }
      // Receiving a valid synthesis completes this job. A failed or interrupted
      // response keeps its idempotency key for recovery after a refresh.
      identity.current = null;
      try {
        if (JSON.parse(sessionStorage.getItem(retryKey) || 'null')?.id === job.id) {
          sessionStorage.removeItem(retryKey);
        }
      } catch { /* Tab storage is optional. */ }
      setReview(data);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Review unavailable.');
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function addToDraft() {
    if (!review) return;
    const contributors = review.contributors.join(', ') || 'none';
    onDraft([
      `Council review for job ${review.requestId}`, `Task: ${brief.trim()}`,
      `Reviewers who contributed: ${contributors}. Coordinator: ${review.provider} (${review.model}).`,
      resultLabels[review.collaborationStatus], review.message,
    ].join('\n\n'));
    setHandedOff(true);
  }

  return (
    <details open={expanded} className="shrink-0 border-b border-slate-300 bg-white px-4 py-2 text-sm text-slate-950">
      <summary className="cursor-pointer font-semibold">Council review</summary>
      <div className="max-h-[40dvh] space-y-3 overflow-y-auto py-3">
        <label className="block font-semibold">
          Shareable task brief
          <textarea maxLength={8000} rows={3} value={brief} disabled={busy}
            onChange={event => { setBrief(event.target.value); setReview(null); setFailedOutcomes([]); setError(''); setHandedOff(false); }}
            className="mt-1 block w-full rounded-lg border border-slate-400 bg-white p-2 font-normal text-slate-950" />
        </label>
        <p className="text-xs text-slate-700">PARIS sends this brief to configured external reviewers. Omit credentials and private student or financial information.</p>
        <button type="button" disabled={busy || !brief.trim()} onClick={() => void reviewBrief()}
          className="rounded-lg bg-slate-900 px-3 py-2 font-semibold text-white disabled:opacity-50">
          {busy ? 'Review in progress…' : 'Share brief and request review'}
        </button>
        {error && <div role="alert">
          <p className="text-red-800">{error}</p>
          {failedOutcomes.length > 0 && <Participation outcomes={failedOutcomes} />}
        </div>}
        {review && <div role="region" aria-label="Council result" aria-live="polite" className="space-y-2 border-t pt-3">
          <h3 className="font-bold">{resultLabels[review.collaborationStatus]}</h3>
          <Participation outcomes={review.outcomes} />
          <p className="text-xs text-slate-700">PARIS synthesis · {review.provider} · {review.model}</p>
          <p className="whitespace-pre-wrap break-words">{review.message}</p>
          <button type="button" disabled={handedOff} onClick={addToDraft}
            className="rounded-lg border border-slate-400 px-3 py-2 font-semibold disabled:opacity-60">
            {handedOff ? 'Added to PARIS draft' : 'Add review to PARIS draft'}
          </button>
        </div>}
      </div>
    </details>
  );
}
