'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import ExamMonitor from '@/components/exam/ExamMonitor';
export default function NativeExam({ attemptId }: { attemptId: string }) {
  const [exam, setExam] = useState<any>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const answerRef = useRef<Record<number, number>>({});
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const revision = useRef(0);
  const expiryAttempted = useRef(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(true);
  const [remaining, setRemaining] = useState(0);
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [optOut, setOptOut] = useState(true);
  const send = useCallback(
    async (action: string, payload: Record<string, unknown> = {}) => {
      const response = await fetch('/api/exams/native', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, attemptId, ...payload }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || 'Examination operation failed. Notify your proctor.');
      return result.data;
    },
    [attemptId],
  );
  const load = useCallback(async () => {
    const response = await fetch(`/api/exams/native?attemptId=${encodeURIComponent(attemptId)}`, {
      cache: 'no-store',
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || 'Exam unavailable. Notify your assigned proctor.');
    const value = result.data;
    const restored = Object.fromEntries(
      (value.questions || [])
        .filter((q: any) => Number.isInteger(q.savedAnswer))
        .map((q: any) => [q.position, q.savedAnswer]),
    );
    answerRef.current = restored;
    setAnswers(restored);
    setExam(value);
    setOptOut(value.directoryOptOut !== false);
    setRemaining(Math.max(0, Math.floor((Date.parse(value.expiresAt) - Date.now()) / 1000)));
  }, [attemptId]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);
  useEffect(() => {
    if (!exam || exam.submittedAt) return;
    const timer = setInterval(
      () => setRemaining(Math.max(0, Math.floor((Date.parse(exam.expiresAt) - Date.now()) / 1000))),
      1000,
    );
    return () => clearInterval(timer);
  }, [exam]);
  const encodedAnswers = (value: Record<number, number>) =>
    Object.entries(value).map(([position, answer]) => ({ position: Number(position), answer }));
  const save = (value: Record<number, number>) => {
    const currentRevision = ++revision.current;
    setSaved(false);
    saveQueue.current = saveQueue.current
      .catch(() => {})
      .then(async () => {
        await send('checkpoint', { answers: encodedAnswers(value) });
        if (currentRevision === revision.current) {
          setSaved(true);
          setError('');
        }
      });
    void saveQueue.current.catch((e) =>
      setError(
        `${e.message} Your latest changes are not saved. Notify your proctor or retry saving.`,
      ),
    );
    return saveQueue.current;
  };
  const finish = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      await saveQueue.current.catch(() => {});
      await send('submit', {
        answers: Object.entries(answerRef.current).map(([position, answer]) => ({
          position: Number(position),
          answer,
        })),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Submission failed. Notify your proctor.');
    } finally {
      setBusy(false);
    }
  }, [load, send]);
  useEffect(() => {
    if (
      !exam ||
      exam.submittedAt ||
      !exam.acknowledgedAt ||
      remaining > 0 ||
      Date.parse(exam.expiresAt) > Date.now() ||
      expiryAttempted.current
    )
      return;
    expiryAttempted.current = true;
    void finish();
  }, [exam, remaining, finish]);
  if (!exam)
    return (
      <p role="status" className="mt-6">
        {error || 'Loading your exam…'}
      </p>
    );
  const notice = (
    <section className="rounded-xl border p-5" aria-label="Testing contact and delivery notice">
      <h2 className="text-lg font-bold">Testing contact and results notice</h2>
      <p>
        {exam.notice?.program} — {exam.notice?.programContact}
      </p>
      <p>
        Proctor: {exam.notice?.proctor} — {exam.notice?.proctorContact}
      </p>
      <p>
        Results expected by{' '}
        {exam.notice?.resultsDue
          ? new Date(exam.notice.resultsDue).toLocaleString()
          : 'the date supplied by your proctor'}
        .
      </p>
      <p>
        If you pass, your certification card is due by{' '}
        {exam.notice?.cardDue
          ? new Date(exam.notice.cardDue).toLocaleString()
          : 'the date supplied by your proctor'}
        . Contact the program if delivery is delayed.
      </p>
    </section>
  );
  if (exam.submittedAt)
    return (
      <section className="mt-6 space-y-5">
        <h2 className="text-xl font-bold">{exam.passed ? 'Exam passed' : 'Exam not passed'}</h2>
        <p>
          Your result has been recorded. Passing results require certification review before a card
          is issued.
        </p>
        <ul>
          {Object.entries(exam.sections || {}).map(([section, value]: [string, any]) => (
            <li key={section}>
              {section}: {value.correct}/{value.total} — {value.passed ? 'Passed' : 'Not passed'}
            </li>
          ))}
        </ul>
        {notice}
        <a
          className="inline-block font-bold text-blue-700 underline"
          href={`/api/exams/native/card?attemptId=${attemptId}`}
        >
          Check for issued certification card
        </a>
      </section>
    );
  if (!exam.acknowledgedAt)
    return (
      <form
        className="mt-6 space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await send('acknowledge', { directoryOptOut: optOut });
            await load();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Acknowledgment failed');
          } finally {
            setBusy(false);
          }
        }}
      >
        {notice}
        <p>
          This is a closed-book, in-person proctored examination. Put away notes, reference material
          and personal devices as directed by your proctor. The timer is already running; ask your
          proctor about any interruption. Saved responses can be restored after a reload. At expiry,
          only responses received before expiry count.
        </p>
        <p>
          If certified, your name, city of residence, certification type and certification date will
          appear in the public technician directory unless you opt out. Your address, identification
          and answers stay private.
        </p>
        <label className="block">
          <input type="checkbox" checked={optOut} onChange={(e) => setOptOut(e.target.checked)} /> I
          opt out of the public technician directory.
        </label>
        <label className="block">
          <input
            type="checkbox"
            required
            checked={rulesAccepted}
            onChange={(e) => setRulesAccepted(e.target.checked)}
          />{' '}
          I received the notice and understand the closed-book rules.
        </label>
        {error && <p role="alert">{error}</p>}
        <button
          disabled={busy || !rulesAccepted || remaining === 0}
          className="rounded bg-blue-700 px-5 py-3 font-bold text-white"
        >
          Continue to examination
        </button>
      </form>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void finish();
      }}
      className="mt-6 space-y-6"
    >
      <ExamMonitor examSessionId={exam.sessionId} />
      <div className="sticky top-0 rounded-xl border bg-white p-4">
        <strong>
          Time remaining: {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
        </strong>
        <p role="status">{saved ? 'Responses saved on the server.' : 'Saving responses…'}</p>
        <p>
          Closed book. Your assigned proctor must remain present. Unanswered questions receive no
          credit.
        </p>
      </div>
      {error && (
        <div role="alert" className="rounded border border-red-300 p-4">
          <p>{error}</p>
          <button
            type="button"
            disabled={busy || remaining === 0}
            onClick={() => void save(answerRef.current)}
          >
            Retry saving responses
          </button>
        </div>
      )}
      {exam.questions.map((q: any) => (
        <fieldset key={q.position} className="rounded-xl border p-5">
          <legend className="px-2 font-bold">
            {q.position}. {q.prompt}
          </legend>
          {q.choices.map((choice: string, index: number) => (
            <label key={index} className="my-2 flex gap-3 rounded border p-3">
              <input
                type="radio"
                name={`q-${q.position}`}
                value={index}
                checked={answers[q.position] === index}
                disabled={remaining === 0 || busy}
                onChange={() => {
                  const next = { ...answerRef.current, [q.position]: index };
                  answerRef.current = next;
                  setAnswers(next);
                  void save(next);
                }}
              />
              {choice}
            </label>
          ))}
        </fieldset>
      ))}
      <button disabled={busy} className="rounded-xl bg-blue-700 px-6 py-3 font-bold text-white">
        {busy ? 'Submitting…' : 'Submit exam'}
      </button>
      {notice}
    </form>
  );
}
