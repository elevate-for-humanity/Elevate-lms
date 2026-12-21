'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  COMPLETION_DISCLOSURE,
  IRS_WHERE_MY_REFUND_URL,
  TRACKER_STATE_LABELS,
  TRACKER_TRANSITIONS,
  type TrackerState,
} from '@/lib/tax-software/workspace';

type Tracker = {
  state: TrackerState;
  label: string;
  history: { state: TrackerState; at: string; source: string }[];
  disclosure: string;
};

/** Next taxpayer-reported steps offered for each tracker state. */
const NEXT_STEP_LABELS: Partial<Record<TrackerState, string>> = {
  mailed_to_irs: 'I mailed my return to the IRS',
  preparer_handoff_requested: 'I asked a preparer to e-file for me (Form 8879)',
  preparer_filed: 'My preparer filed my return',
  refund_received: 'I received my refund',
  amount_paid: 'I paid the amount I owed',
  packet_ready: 'Download the print/sign/mail packet instead',
};

/**
 * Honest completion path + tracker. The workspace prepares the return and
 * does not submit it to the IRS: finish by print/sign/mail, or authorize a
 * preparer to e-file with Form 8879. Tracker states after filing are
 * taxpayer-reported; refund status itself comes from the IRS.
 */
export function TaxCompletionPanel({
  returnId,
  hasCalculation,
  signedInWorkspace,
}: {
  returnId: string;
  hasCalculation: boolean;
  signedInWorkspace: boolean;
}) {
  const [tracker, setTracker] = useState<Tracker | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        '/api/tax/returns/tracker?returnId=' + encodeURIComponent(returnId),
        { cache: 'no-store' },
      );
      const body = await res.json();
      if (!res.ok) throw Error(body.error || 'Unable to load tracker');
      setTracker(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load tracker');
    }
  }, [returnId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function downloadPacket(kind: 'review' | 'mail' | 'form8879', filename: string) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(
        '/api/tax/returns/packet?returnId=' +
          encodeURIComponent(returnId) +
          '&kind=' +
          kind,
        { cache: 'no-store' },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw Error(body.error || 'Unable to prepare packet');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to prepare packet');
    } finally {
      setBusy(false);
    }
  }

  async function reportState(state: TrackerState) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/tax/returns/tracker', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ returnId, state }),
      });
      const body = await res.json();
      if (!res.ok) throw Error(body.error || 'Unable to update tracker');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update tracker');
    } finally {
      setBusy(false);
    }
  }

  const nextStates = tracker
    ? TRACKER_TRANSITIONS[tracker.state].filter((state) => NEXT_STEP_LABELS[state])
    : [];

  return (
    <section className="mt-10" aria-labelledby="tax-completion-heading">
      <h2 id="tax-completion-heading" className="text-2xl font-bold">
        Finish filing — and track your return
      </h2>
      <p className="mt-3 rounded-lg bg-amber-50 p-4 text-sm leading-6">{COMPLETION_DISCLOSURE}</p>

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        <article className="rounded-2xl border p-5">
          <h3 className="text-lg font-bold">Option 1: Print, sign and mail</h3>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Download the packet with your full return amounts and mailing
            instructions, sign the printed forms, attach W-2 copies, and mail
            to the IRS address for your state.
          </p>
          <button
            onClick={() => void downloadPacket('mail', 'print-sign-mail-packet.txt')}
            disabled={busy || !hasCalculation}
            className="mt-4 rounded-xl bg-sky-800 px-5 py-3 font-semibold text-white disabled:opacity-50"
          >
            Download print/sign/mail packet
          </button>
          {!hasCalculation && (
            <p className="mt-2 text-sm text-slate-600">Calculate your return first.</p>
          )}
        </article>
        <article className="rounded-2xl border p-5">
          <h3 className="text-lg font-bold">Option 2: Preparer e-files for you</h3>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Authorize a preparer / Electronic Return Originator to e-file with
            IRS Form 8879. The preparer completes the official form with you,
            transmits the return, and confirms IRS acceptance.
          </p>
          <button
            onClick={() => void downloadPacket('form8879', 'form-8879-preparer-handoff.txt')}
            disabled={busy || !hasCalculation || !signedInWorkspace}
            className="mt-4 rounded-xl bg-sky-800 px-5 py-3 font-semibold text-white disabled:opacity-50"
          >
            Download Form 8879 handoff packet
          </button>
          {!signedInWorkspace && (
            <p className="mt-2 text-sm text-slate-600">
              Save your taxpayer details and signature authorization above first.
            </p>
          )}
        </article>
      </div>
      <button
        onClick={() => void downloadPacket('review', 'tax-return-review-copy.txt')}
        disabled={busy || !hasCalculation}
        className="mt-4 font-semibold text-sky-800 underline disabled:opacity-50"
      >
        Download a printable copy of my full return review
      </button>

      <h3 className="mt-8 text-lg font-bold">Return and refund tracker</h3>
      {tracker ? (
        <>
          <p className="mt-2" role="status">
            Current status: <span className="font-semibold">{tracker.label}</span>
          </p>
          <p className="mt-1 text-sm text-slate-600">{tracker.disclosure}</p>
          {tracker.history.length > 0 && (
            <ol className="mt-4 space-y-2 text-sm">
              {tracker.history.map((entry, index) => (
                <li key={index} className="rounded-lg border p-3">
                  {TRACKER_STATE_LABELS[entry.state] ?? entry.state} —{' '}
                  {new Date(entry.at).toLocaleString()} ({entry.source})
                </li>
              ))}
            </ol>
          )}
          {nextStates.length > 0 && (
            <div className="mt-5 flex flex-wrap gap-3">
              {nextStates.map((state) => (
                <button
                  key={state}
                  onClick={() => void reportState(state)}
                  disabled={busy}
                  className="rounded-xl border border-sky-800 px-4 py-2 font-semibold text-sky-800 disabled:opacity-50"
                >
                  {NEXT_STEP_LABELS[state]}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="mt-2 text-slate-600">Loading tracker…</p>
      )}
      <p className="mt-5 text-sm">
        Filed already? Check your refund with the IRS:{' '}
        <a
          href={IRS_WHERE_MY_REFUND_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-sky-800 underline"
        >
          IRS Where&apos;s My Refund
        </a>
      </p>
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 p-4 font-semibold text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
