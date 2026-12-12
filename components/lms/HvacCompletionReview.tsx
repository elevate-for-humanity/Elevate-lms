'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { serviceLesson, systems, titles, type Equipment } from '@/lib/lms/hvac-service-call';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';

type Score = {
  system: Equipment;
  attempts: number;
  best: number | null;
  mastered: boolean;
  updatedAt: string | null;
};

function ServiceScores({ accountId }: { accountId: string }) {
  const [scores, setScores] = useState<Score[]>([]);
  const [status, setStatus] = useState('');
  const [checking, setChecking] = useState(false);
  const requested = useRef(false);
  const current = useRef(0);
  const load = useCallback(async () => {
    const revision = ++current.current;
    requested.current = true;
    setChecking(true);
    setScores([]);
    setStatus('Checking saved service calls…');
    try {
      const query = new URLSearchParams({
        courseId: HVAC_COURSE_ID,
        lessonId: serviceLesson,
        serviceCall: 'summary',
      });
      const response = await fetch('/api/learner/hvac-simulations?' + query, {
        cache: 'no-store',
        headers: { 'x-workbook-owner': accountId },
      });
      if (!response.ok)
        throw Error(
          response.status === 403
            ? 'Chapter 14 access is required to view saved service calls.'
            : 'Could not verify your saved service calls. Reopen your workbook and try again.',
        );
      const data = await response.json();
      if (
        data.accountId !== accountId ||
        !Array.isArray(data.scores) ||
        data.scores.length !== systems.length ||
        systems.some((system, i) => {
          const score = data.scores[i];
          return (
            score?.system !== system ||
            !Number.isSafeInteger(score.attempts) ||
            score.attempts < 0 ||
            typeof score.mastered !== 'boolean' ||
            (score.attempts === 0
              ? score.best !== null || score.mastered
              : !Number.isInteger(score.best) ||
                score.best < 0 ||
                score.best > 100 ||
                (score.mastered && score.best < 80))
          );
        })
      )
        throw Error('The saved scorecard could not be verified.');
      if (current.current === revision) {
        setScores(data.scores);
        setStatus('');
      }
    } catch (error) {
      if (current.current === revision)
        setStatus(error instanceof Error ? error.message : 'Scorecard unavailable.');
    } finally {
      if (current.current === revision) setChecking(false);
    }
  }, [accountId]);
  useEffect(() => {
    const requests = current;
    const reload = () => {
      if (requested.current) void load();
    };
    window.addEventListener('hvac-service-score-saved', reload);
    return () => {
      requests.current++;
      window.removeEventListener('hvac-service-score-saved', reload);
    };
  }, [load]);
  return (
    <section
      aria-label="Independent service-call scores"
      className="my-4 space-y-3 rounded-lg border border-slate-300 p-4"
    >
      <h3 className="font-bold">Chapter 14 · Independent service calls</h3>
      <p>
        Simulation scores are separate from supervised practical approvals, course completion and
        hours.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={checking}
          onClick={() => void load()}
          className="min-h-12 rounded-lg bg-teal-900 px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          {scores.length ? 'Refresh service-call scores' : 'View saved service-call scores'}
        </button>
        <a className="py-3 font-bold text-blue-800 underline" href="#section-14">
          Open Chapter 14
        </a>
      </div>
      {status && <p role="status">{status}</p>}
      {scores.length > 0 && (
        <ul className="divide-y divide-slate-300">
          {scores.map((score) => (
            <li key={score.system} className="py-2">
              <strong>{titles[score.system]}</strong>
              <p>
                {score.attempts} finished · Best{' '}
                {score.best === null ? 'pending' : score.best + '/100'} ·{' '}
                {score.mastered
                  ? 'Passed'
                  : score.attempts
                    ? 'Review required'
                    : score.updatedAt
                      ? 'In progress'
                      : 'Not started'}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function HvacCompletionReview({
  readOnly,
  accountId,
}: {
  readOnly: boolean;
  accountId: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [missing, setMissing] = useState<string[]>([]);
  async function review() {
    setBusy(true);
    setMessage('Checking saved course requirements…');
    setMissing([]);
    try {
      const response = await fetch(`/api/courses/${HVAC_COURSE_ID}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await response.json();
      if (!response.ok) {
        setMissing(Array.isArray(data.missingRequirements) ? data.missingRequirements : []);
        throw Error(data.error || 'Completion review could not finish.');
      }
      setMessage(
        'Course requirements verified. Your completion record and certificate are available in your learner dashboard. Program practical and external credential requirements remain separate.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Completion review could not finish.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="my-6 rounded-xl border border-stone-400 bg-white p-5"
      aria-label="Final HVAC course completion review"
    >
      <h2 className="text-xl font-bold">Finished the workbook and practice tests?</h2>
      <p className="mt-3 leading-relaxed">
        After all lessons, saved workbook responses, chapter reviews, instructor approvals for
        Chapters 8, 9, 10 and 12, a supervised Chapter 8 equipment checkoff, and four practice
        passes are complete, request the server's final course check. The review checks your
        existing records and awards no practical hours.
      </p>
      {!readOnly && accountId && <ServiceScores key={accountId} accountId={accountId} />}
      <button
        type="button"
        disabled={readOnly || busy}
        onClick={() => void review()}
        className="mt-4 min-h-12 rounded-lg bg-stone-900 px-5 py-3 font-bold text-white disabled:opacity-50"
      >
        {readOnly
          ? 'Completion review is disabled in administrator preview'
          : busy
            ? 'Checking…'
            : 'Check requirements and finish course'}
      </button>
      {message && (
        <p role="status" className="mt-4 font-semibold">
          {message}
        </p>
      )}
      {missing.length > 0 && (
        <ul className="mt-3 list-disc space-y-2 pl-6">
          {missing.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
