'use client';

import { stripStoredOptionPrefixes } from '@/lib/lms/quiz-option-text';
import { rotateKnowledgeChecksWithMapping } from '@/lib/course-factory/knowledge-check-rotation';

import WorkbookNarration from '@/components/lms/WorkbookNarration';
import { HVAC_PRACTICE_LESSONS } from '@/lib/lms/hvac-workbook-contract';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { useTheoryTimeclock } from '@/lib/lms/useTheoryTimeclock';
import { TheoryTimeclockPanel } from '@/components/lms/TheoryTimeclock';

type QuizQuestion = {
  id?: string;
  question?: string;
  question_text?: string;
  options?: unknown[];
  correctAnswer?: number;
  correct_answer?: number | string;
  explanation?: string;
};

interface Props {
  timeLimitMinutes?: number | null;
  savedPassingScore?: number | null;
  initiallyCompleted?: boolean;
  continueAfterSave?: { href: string; label: string };
  theoryClockEnabled?: boolean;
  courseId: string;
  lessonId: string;
  lessonType: string;
  moduleOrder: number;
  passingScore: number;
  questions: QuizQuestion[];
}

export default function LessonProgressClient({
  timeLimitMinutes = null,
  savedPassingScore = null,
  initiallyCompleted = false,
  continueAfterSave,
  theoryClockEnabled = true,
  courseId,
  lessonId,
  lessonType,
  moduleOrder,
  passingScore,
  questions,
}: Props) {
  const router = useRouter();
  const startedAt = useRef(Date.now());
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<
    Array<{ question: string; correct: boolean; correctAnswer: string | null; explanation: string }>
  >([]);
  const [completed, setCompleted] = useState(initiallyCompleted);
  const [retaking, setRetaking] = useState(false);
  const timedAssessment = Number.isFinite(timeLimitMinutes) && Number(timeLimitMinutes) > 0;
  const [timedExamStarted, setTimedExamStarted] = useState(!timedAssessment);
  const [secondsRemaining, setSecondsRemaining] = useState(
    timedAssessment ? Number(timeLimitMinutes) * 60 : 0,
  );
  const [timeExpired, setTimeExpired] = useState(false);
  const clock = useTheoryTimeclock(courseId, lessonId, theoryClockEnabled);
  const [clockTarget, setClockTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setClockTarget(document.getElementById('theory-timeclock-slot'));
  }, []);

  const isGated = ['checkpoint', 'quiz', 'exam'].includes(lessonType);
  useEffect(() => {
    if (!timedAssessment || !timedExamStarted || timeExpired || completed) return;
    if (secondsRemaining <= 0) {
      setTimeExpired(true);
      setResult('Time expired. Review your work and start a new timed attempt.');
      return;
    }
    const timer = window.setTimeout(() => setSecondsRemaining((seconds) => seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [timedAssessment, timedExamStarted, timeExpired, completed, secondsRemaining]);
  const normalized = useMemo(
    () =>
      questions.map((q, index) => ({
        id: q.id || `q-${index + 1}`,
        text: q.question || q.question_text || `Question ${index + 1}`,
        options: Array.isArray(q.options) ? stripStoredOptionPrefixes(q.options.map(String)) : [],
        explanation: q.explanation || '',
      })),
    [questions],
  );

  // Every retake of the quick check presents a rotated question and option
  // order (seeded by the retake count), never the identical sequence. The
  // checkpoint endpoint scores canonical indices, so answers collected
  // against the rotated presentation are translated back through the
  // rotation mapping before they are submitted.
  const [quickCheckAttempt, setQuickCheckAttempt] = useState(0);
  const quickCheckRotation = useMemo(
    () =>
      rotateKnowledgeChecksWithMapping(
        normalized.map((q) => ({
          question: q.text,
          options: q.options,
          id: q.id,
          explanation: q.explanation,
        })),
        quickCheckAttempt,
        `${lessonId}-quick-check`,
      ),
    [normalized, quickCheckAttempt, lessonId],
  );
  const displayQuestions = quickCheckRotation.questions.map((q) => ({
    id: String(q.id ?? ''),
    text: q.question,
    options: q.options,
    explanation: typeof q.explanation === 'string' ? q.explanation : '',
  }));

  // Seat-time refusals carry the server's required/actual seconds. Surface
  // them as a live remaining-time message instead of the raw error string —
  // the completion gate itself is unchanged.
  const [seatTime, setSeatTime] = useState<{
    required: number;
    actual: number;
    receivedAt: number;
  } | null>(null);
  const [, setSeatTimeTick] = useState(0);
  const seatTimeRemaining = seatTime
    ? Math.max(
        0,
        seatTime.required -
          seatTime.actual -
          Math.floor((Date.now() - seatTime.receivedAt) / 1000),
      )
    : 0;
  useEffect(() => {
    if (!seatTime || seatTimeRemaining <= 0) return;
    const timer = window.setInterval(() => setSeatTimeTick((tick) => tick + 1), 1000);
    return () => window.clearInterval(timer);
  }, [seatTime, seatTimeRemaining]);

  function captureSeatTime(error: unknown): boolean {
    const info = (error as { seatTime?: { required: number; actual: number } } | null)?.seatTime;
    if (!info) return false;
    setSeatTime({ required: info.required, actual: info.actual, receivedAt: Date.now() });
    return true;
  }

  async function markComplete() {
    await clock.finalize();
    const elapsed = Math.max(0, Math.floor((Date.now() - startedAt.current) / 1000));
    const response = await fetch(`/api/courses/${courseId}/lessons/${lessonId}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeSpentSeconds: elapsed }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || (continueAfterSave && (data.completed !== true || data.lessonId !== lessonId))) {
      const error = new Error(
        data.message || data.error || 'Unable to verify that this lesson was saved.',
      ) as Error & { seatTime?: { required: number; actual: number } };
      if (
        data.error === 'Minimum time requirement not met' &&
        Number.isFinite(Number(data.required)) &&
        Number.isFinite(Number(data.actual))
      ) {
        error.seatTime = { required: Number(data.required), actual: Number(data.actual) };
      }
      throw error;
    }
    setCompleted(true);
    if (continueAfterSave) {
      // A fresh request reads the saved completion and rechecks the next lesson's release/access rules.
      window.location.assign(continueAfterSave.href);
    } else {
      router.refresh();
    }
    return data;
  }

  async function submitCheckpoint() {
    if (timeExpired) {
      setResult('Time expired. Start a new timed attempt before submitting.');
      return;
    }
    if (displayQuestions.length === 0) {
      setResult('This assessment has no questions configured. Contact your instructor.');
      return;
    }
    if (Object.keys(answers).length !== displayQuestions.length) {
      setResult('Answer every question before submitting.');
      return;
    }

    // Translate the answers given against the rotated presentation back to
    // the canonical option indices the checkpoint endpoint scores against.
    const canonicalAnswers: Record<string, number> = {};
    displayQuestions.forEach((displayed, index) => {
      const chosen = answers[displayed.id];
      if (chosen === undefined) return;
      canonicalAnswers[displayed.id] =
        quickCheckRotation.optionOrders[index]?.[chosen] ?? chosen;
    });

    setSaving(true);
    setResult('');
    try {
      const response = await fetch(`/api/lessons/${lessonId}/checkpoint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId,
          moduleOrder,
          answers: canonicalAnswers,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Assessment could not be recorded.');

      setFeedback(Array.isArray(data.feedback) ? data.feedback : []);
      const score = Number(data.score);
      if (!data.passed) {
        // The retake presents a fresh rotated sequence, so the previous
        // attempt's answers and per-question feedback no longer apply.
        setQuickCheckAttempt((attempt) => attempt + 1);
        setAnswers({});
        setFeedback([]);
        setResult(
          `Score: ${score}%. You need ${passingScore}% to pass. Review the lesson and try again — the questions will come in a new order.`,
        );
        return;
      }

      if (isGated) await markComplete();
      setSeatTime(null);
      setResult(
        `Passed with ${score}%. ${isGated ? 'This assessment is complete.' : 'Quick-check result saved. Finish the lesson before marking it complete.'}`,
      );
    } catch (error) {
      if (!captureSeatTime(error)) {
        setResult(error instanceof Error ? error.message : 'Unable to save assessment.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function completeStandardLesson() {
    setSaving(true);
    setResult('');
    try {
      const data = await markComplete();
      setSeatTime(null);
      setResult(
        data?.seatTimeException
          ? 'Lesson completed and progress saved. Your study time was below this lesson’s minimum, so a note was recorded for review — you do not need to redo the lesson.'
          : 'Lesson completed and progress saved.',
      );
    } catch (error) {
      if (!captureSeatTime(error)) {
        setResult(error instanceof Error ? error.message : 'Unable to save progress.');
      }
    } finally {
      setSaving(false);
    }
  }

  const clockPanel = <TheoryTimeclockPanel clock={clock} />;
  return (
    <>
      {theoryClockEnabled
        ? clockTarget
          ? createPortal(clockPanel, clockTarget)
          : clockPanel
        : null}
      <section
        id="lesson-completion"
        tabIndex={-1}
        className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        {savedPassingScore !== null && (
          <div
            className="mb-5 rounded-xl border border-emerald-300 bg-emerald-50 p-4"
            role="status"
          >
            <p className="font-bold">Saved passing result: {savedPassingScore}%.</p>
            <p className="mt-2">
              You do not need to repeat this assessment. Lesson completion also checks the required
              workbook, video and other learning activities.
            </p>
            {!completed && !retaking && (
              <button
                type="button"
                onClick={() => {
                  setRetaking(true);
                  setQuickCheckAttempt((attempt) => attempt + 1);
                  setAnswers({});
                  setFeedback([]);
                  setResult('');
                }}
                className="mt-3 min-h-11 rounded-lg border border-emerald-700 px-4 py-2 font-bold"
              >
                Optional assessment retake
              </button>
            )}
            {isGated && !completed && (
              <button
                type="button"
                onClick={completeStandardLesson}
                disabled={saving}
                className="mt-3 min-h-11 rounded-lg bg-cyan-700 px-4 py-3 font-bold text-white disabled:opacity-60"
              >
                {saving ? 'Saving…' : continueAfterSave ? 'Save & continue' : 'Finish assessment completion'}
              </button>
            )}
          </div>
        )}
        {(isGated || displayQuestions.length > 0) && (savedPassingScore === null || retaking) && (
          <>
            {timedAssessment && !timedExamStarted ? (
              <div className="rounded-xl border border-cyan-300 bg-cyan-50 p-5">
                <h2 className="text-xl font-extrabold text-slate-950">Timed readiness assessment</h2>
                <p className="mt-2 font-medium text-slate-800">
                  You will have {timeLimitMinutes} minutes. The timer starts when you select Start timed assessment.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setTimedExamStarted(true);
                    setTimeExpired(false);
                    setSecondsRemaining(Number(timeLimitMinutes) * 60);
                    startedAt.current = Date.now();
                  }}
                  className="mt-4 min-h-11 rounded-lg bg-cyan-700 px-5 py-3 font-bold text-white"
                >
                  Start timed assessment
                </button>
              </div>
            ) : null}
            {timedAssessment && timedExamStarted ? (
              <p role="timer" className={`mb-4 rounded-lg px-4 py-3 font-extrabold ${timeExpired ? 'bg-red-50 text-red-900' : 'bg-cyan-50 text-cyan-950'}`}>
                Time remaining: {formatStudyTime(secondsRemaining)}
              </p>
            ) : null}
            {(!timedAssessment || timedExamStarted) ? <>
            <h2 className="text-xl font-extrabold text-slate-950">
              {lessonType === 'exam'
                ? 'Final exam'
                : isGated
                  ? 'Module checkpoint'
                  : 'Lesson quick check'}
            </h2>
            <p className="mt-2 text-sm font-medium leading-6 text-slate-700">
              Passing score: {passingScore}%. Your answers are scored and saved by the LMS server.
              {isGated
                ? ' This assessment controls progression.'
                : ' This quick check supports your lesson review.'}
            </p>
            <div className="mt-6 space-y-6">
              {displayQuestions.map((q, questionIndex) => (
                <fieldset key={q.id} className="rounded-xl border border-slate-200 p-5">
                  <legend className="px-1 font-bold text-slate-950">
                    {questionIndex + 1}. {q.text}
                  </legend>
                  {HVAC_PRACTICE_LESSONS.some((test) => test.id === lessonId) && (
                    <details className="my-3">
                      <summary className="cursor-pointer py-2 font-semibold">
                        Listen to this question with PARIS
                      </summary>
                      <WorkbookNarration
                        text={`Question ${questionIndex + 1}. ${q.text} ${q.options.map((option, index) => `${String.fromCharCode(65 + index)}. ${option}`).join(' ')}`}
                      />
                    </details>
                  )}
                  <div className="mt-3 space-y-2">
                    {q.options.map((option, optionIndex) => (
                      <label
                        key={optionIndex}
                        className="flex cursor-pointer items-start gap-3 rounded-lg bg-slate-50 px-4 py-3 font-medium text-slate-800 hover:bg-slate-100"
                      >
                        <input
                          type="radio"
                          name={q.id}
                          value={optionIndex}
                          checked={answers[q.id] === optionIndex}
                          onChange={() => {
                            setAnswers((current) => ({ ...current, [q.id]: optionIndex }));
                            setFeedback([]);
                            setResult('');
                          }}
                          className="mt-1"
                        />
                        <span>{option}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
            <button
              type="button"
              onClick={submitCheckpoint}
              disabled={saving || completed || timeExpired}
              className="mt-6 inline-flex min-h-11 items-center justify-center rounded-lg bg-cyan-700 px-6 py-3 font-bold text-white hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {completed ? 'Completed' : 'Submit assessment'}
            </button>
            {timeExpired ? (
              <button
                type="button"
                onClick={() => {
                  setTimedExamStarted(false);
                  setTimeExpired(false);
                  setSecondsRemaining(Number(timeLimitMinutes) * 60);
                  setAnswers({});
                  setFeedback([]);
                  setResult('');
                  setQuickCheckAttempt((attempt) => attempt + 1);
                }}
                className="mt-4 min-h-11 rounded-lg border border-red-700 px-4 py-2 font-bold text-red-900"
              >
                Start a new timed attempt
              </button>
            ) : null}
            </> : null}
          </>
        )}
        {!isGated && (
          <>
            <h2 className="mt-6 text-xl font-extrabold text-slate-950">Lesson progress</h2>
            <p className="mt-2 text-sm font-medium leading-6 text-slate-700">
              {continueAfterSave
                ? 'Finish any required video, assessment, and workbook review. When your workbook says “Saved to your account,” select Save & continue.'
                : 'Finish the lesson content and video before saving completion. The LMS server enforces enrollment, sequencing, and minimum engagement requirements.'}
            </p>
            <button
              type="button"
              onClick={completeStandardLesson}
              disabled={saving || completed}
              className="mt-5 inline-flex min-h-11 items-center justify-center rounded-lg bg-cyan-700 px-6 py-3 font-bold text-white hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : completed ? (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              ) : null}
              {completed ? 'Completed' : continueAfterSave ? 'Save & continue' : 'Mark lesson complete'}
            </button>
          </>
        )}

        {completed && continueAfterSave && (
          <a href={continueAfterSave.href} className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-cyan-800 px-5 py-3 font-bold text-white">
            {continueAfterSave.label}
          </a>
        )}

        {feedback.length > 0 && (
          <section className="mt-6 space-y-3" aria-label="Assessment answer feedback">
            <h3 className="text-xl font-bold">Check your answers</h3>
            {feedback.map((item, index) => (
              <article
                key={index}
                className={`rounded-lg border p-4 ${item.correct ? 'border-emerald-400 bg-emerald-50' : 'border-amber-400 bg-amber-50'}`}
              >
                <p className="font-bold">
                  {index + 1}. {item.question}
                </p>
                <p className="mt-2 font-semibold">
                  {item.correct ? 'Correct answer.' : 'Not quite. Try again.'}
                </p>
                {!item.correct && item.correctAnswer && (
                  <p className="mt-2">
                    Correct answer: <strong>{item.correctAnswer}</strong>
                  </p>
                )}
                <p className="mt-2">{item.explanation}</p>
              </article>
            ))}
          </section>
        )}
        {result ? (
          <p
            className={`mt-4 rounded-lg px-4 py-3 text-sm font-bold ${completed ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-950'}`}
          >
            {result}
          </p>
        ) : null}
        {seatTime ? (
          <p
            role="status"
            className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-sm font-bold text-amber-950"
          >
            {seatTimeRemaining > 0
              ? `About ${formatStudyTime(seatTimeRemaining)} of study time remaining — keep this lesson open, then select ${continueAfterSave ? '“Save & continue”' : '“Mark lesson complete”'} again.`
              : `Your study time is met — select ${continueAfterSave ? '“Save & continue”' : '“Mark lesson complete”'} again to save your completion.`}
          </p>
        ) : null}
      </section>
    </>
  );
}

function formatStudyTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minuteText = `${minutes} minute${minutes === 1 ? '' : 's'}`;
  return seconds > 0 ? `${minuteText} ${seconds} second${seconds === 1 ? '' : 's'}` : minuteText;
}
