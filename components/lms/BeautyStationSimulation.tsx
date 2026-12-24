'use client';

import { lazy, Suspense, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardCheck, RotateCcw } from 'lucide-react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { BEAUTY_PRACTICE_TARGETS } from '@/lib/lms/beauty-workbook-practice';
import {
  beautyStationResponseCount,
  type BeautyStationSimulationConfig,
} from '@/lib/lms/beauty-station-simulation';

const WorkbookStation3D = lazy(() => import('./WorkbookStation3D'));

type Interaction = {
  id: string;
  type: string;
  title: string;
  position: string;
  completed: boolean;
  score?: number;
  attempts: number;
  data: any;
};

type AttemptResult = {
  score: number;
  completed: boolean;
  attempts: number;
  weak_objectives?: string[];
  feedback?: {
    message?: string;
    hardFail?: string | null;
    checks?: Array<{
      key: string;
      label: string;
      passed: boolean;
      points: number;
      maxPoints: number;
    }>;
  };
};

/**
 * 3D beauty station lab player. Walks the authored steps of a
 * `beauty-station-3d` configuration (lib/lms/beauty-station-simulation.ts)
 * at the program's 3D workstation — the learner selects the correct area of
 * the station for each stage of a real service and makes the judgment call
 * that belongs there — then submits the int-encoded attempt to the learner
 * interactions API, which scores it server-side and records it in
 * interaction_progress. Mirrors the manifold gauge and scenario lab
 * players' contract. The labeled area buttons set the same answers as the
 * 3D model, so the lab is fully usable without WebGL.
 */
export default function BeautyStationSimulation({
  interaction,
  courseId,
  lessonId,
}: {
  interaction: Interaction;
  courseId: string;
  lessonId: string;
}) {
  const config = interaction.data as BeautyStationSimulationConfig;
  const targets = BEAUTY_PRACTICE_TARGETS[config.variant] ?? [];
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [activeStep, setActiveStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const requestLock = useRef(false);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [saveError, setSaveError] = useState('');

  const step = config.steps[activeStep];
  const answeredCount = config.steps.filter((_, i) => answers[i] !== undefined).length;
  const canSubmit = answeredCount === config.steps.length && !result;

  function chooseTarget(pointId: string) {
    if (result || requestLock.current) return;
    const index = targets.findIndex((target) => pointId === target.id);
    if (index < 0) return;
    if (step?.kind === 'target') {
      setAnswers((prev) => ({ ...prev, [activeStep]: index }));
    }
  }

  function chooseOption(optionIndex: number) {
    if (result || requestLock.current) return;
    setAnswers((prev) => ({ ...prev, [activeStep]: optionIndex }));
  }

  async function submit() {
    if (!canSubmit || requestLock.current) return;
    requestLock.current = true;
    setSaving(true);
    setSaveError('');
    const responses = new Array(beautyStationResponseCount(config)).fill(0);
    config.steps.forEach((_, index) => {
      responses[index] = answers[index] ?? 0;
    });
    try {
      const response = await fetch('/api/learner/interactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId,
          lessonId,
          interactionId: interaction.id,
          interactionType: 'simulation',
          responses,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? 'Progress could not be saved');
      setResult(body.attempt as AttemptResult);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Progress could not be saved');
    } finally {
      requestLock.current = false;
      setSaving(false);
    }
  }

  function retry() {
    setAnswers({});
    setActiveStep(0);
    setResult(null);
    setSaveError('');
  }

  const selectedPointId =
    step?.kind === 'target' && answers[activeStep] !== undefined
      ? targets[answers[activeStep]]?.id
      : undefined;

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center gap-2">
        <ClipboardCheck className="h-5 w-5 text-indigo-700" />
        <h3 className="font-extrabold">{config.title}</h3>
      </div>
      <p className="text-sm text-slate-700">{config.setting}</p>
      <p className="mt-1 text-sm text-slate-600">{config.description}</p>

      <ErrorBoundary
        fallback={
          <p role="status" className="my-4 rounded-xl bg-stone-100 p-4">
            The 3D view could not load. Use the labeled area buttons below to
            work this lab.
          </p>
        }
      >
        <Suspense
          fallback={
            <p role="status" className="my-4">
              Loading the 3D station… The area buttons below are available.
            </p>
          }
        >
          <WorkbookStation3D
            variant={config.variant}
            selectedPointId={selectedPointId}
            onSelectPoint={chooseTarget}
            showControls={false}
          />
        </Suspense>
      </ErrorBoundary>

      <div className="mt-4 flex flex-wrap gap-2" aria-label="Lab steps">
        {config.steps.map((s, index) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={activeStep === index}
            disabled={Boolean(result)}
            onClick={() => setActiveStep(index)}
            className={`min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold ${
              activeStep === index
                ? 'border-slate-900 bg-slate-100'
                : 'border-slate-300'
            }`}
          >
            {index + 1}. {s.title}
            {answers[index] !== undefined ? ' — answered' : ''}
          </button>
        ))}
      </div>

      {step && !result ? (
        <fieldset disabled={saving} className="mt-5">
          <legend className="font-bold">
            Step {activeStep + 1} of {config.steps.length}: {step.title}
          </legend>
          <p className="mt-2 text-slate-800">{step.prompt}</p>
          {step.kind === 'target' ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {targets.map((target) => (
                <button
                  key={target.id}
                  type="button"
                  aria-pressed={selectedPointId === target.id}
                  onClick={() => chooseTarget(target.id)}
                  className={`min-h-11 rounded-lg border px-3 py-2 font-semibold ${
                    selectedPointId === target.id
                      ? 'border-violet-700 bg-violet-50'
                      : 'border-slate-400'
                  }`}
                >
                  {target.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              {step.options.map((option, optionIndex) => (
                <button
                  key={optionIndex}
                  type="button"
                  aria-pressed={answers[activeStep] === optionIndex}
                  onClick={() => chooseOption(optionIndex)}
                  className={`block min-h-11 w-full rounded-lg border px-3 py-2 text-left font-medium ${
                    answers[activeStep] === optionIndex
                      ? 'border-violet-700 bg-violet-50'
                      : 'border-slate-300'
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={activeStep === 0}
              onClick={() => setActiveStep((value) => Math.max(0, value - 1))}
              className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 font-semibold disabled:opacity-40"
            >
              Previous step
            </button>
            <button
              type="button"
              disabled={activeStep >= config.steps.length - 1}
              onClick={() =>
                setActiveStep((value) => Math.min(config.steps.length - 1, value + 1))
              }
              className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 font-semibold disabled:opacity-40"
            >
              Next step
            </button>
            <button
              type="button"
              disabled={!canSubmit || saving}
              onClick={submit}
              className="min-h-11 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-40"
            >
              {saving ? 'Checking…' : 'Check my work'}
            </button>
            <span className="text-sm text-slate-600">
              {answeredCount} of {config.steps.length} steps answered
            </span>
          </div>
          {saveError ? (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-red-900">
              {saveError}
            </p>
          ) : null}
        </fieldset>
      ) : null}

      {result ? (
        <div className="mt-5">
          <p
            role="status"
            className={`rounded-lg p-4 ${
              result.completed
                ? 'bg-emerald-50 text-emerald-900'
                : 'bg-amber-50 text-amber-950'
            }`}
          >
            {result.completed ? (
              <CheckCircle2 className="mr-2 inline h-5 w-5" />
            ) : (
              <AlertTriangle className="mr-2 inline h-5 w-5" />
            )}
            Score {result.score}% —{' '}
            {result.completed ? 'lab standard met.' : 'lab standard not met yet.'}{' '}
            {result.feedback?.message ?? ''}
          </p>
          {Array.isArray(result.feedback?.checks) ? (
            <ul className="mt-3 space-y-1 text-sm">
              {result.feedback.checks.map((check) => (
                <li key={check.key}>
                  {check.passed ? 'Passed' : 'Not yet'} — {check.label} —{' '}
                  {check.points}/{check.maxPoints}
                </li>
              ))}
            </ul>
          ) : null}
          <button
            type="button"
            onClick={retry}
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 font-semibold"
          >
            <RotateCcw className="h-4 w-4" /> Try the lab again
          </button>
        </div>
      ) : null}

      <ul className="mt-5 list-disc space-y-1 pl-5 text-sm text-slate-600">
        {config.instructions.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
