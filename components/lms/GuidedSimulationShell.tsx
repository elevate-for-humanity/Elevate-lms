'use client';

import { useEffect, useState, type ReactNode } from 'react';
import WorkbookNarration from './WorkbookNarration';
import {
  buildGuidedFeedback,
  buildStepDemonstration,
  type GuidedSimFeedback,
  type GuidedSimStep,
} from '@/lib/lms/guided-simulation';
import { buildStepNarration } from '@/lib/lms/guided-narration';

type Props = {
  /** Activity title, used in guide narration. */
  title: string;
  /** The step the learner is currently on, or null while the activity loads / after it finishes. */
  step: GuidedSimStep | null;
  /** 1-based position of the current step. */
  stepNumber: number;
  stepCount: number;
  /** True when the activity reports all steps complete. */
  finished: boolean;
  /** The activity's latest per-step feedback, when it has produced any. */
  feedback: GuidedSimFeedback | null;
  /** Called with the demonstration's highlight target as the phase changes (null when none / guide phase). */
  onDemoTargetChange?: (targetId: string | null) => void;
  children: ReactNode;
};

const buttonClass =
  'min-h-11 rounded-lg px-4 py-3 text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Guided-simulation shell: wraps any step-structured activity with the
 * teaching sequence from lib/lms/guided-simulation.ts —
 * demonstrate → guide → feedback — for the current step.
 *
 * DEMONSTRATE comes first: while the demonstration for a step is showing,
 * the activity below is inert (visible, so the learner can watch the
 * scene and the highlighted target, but not submittable). The learner
 * explicitly hands off with "Your turn" before attempting. GUIDE keeps
 * step-synced narration beside the attempt, with a one-tap return to the
 * demonstration. FEEDBACK surfaces the activity's own per-step feedback
 * with its teaching explanation in the guide panel as soon as it arrives.
 *
 * The shell is purely presentational: it never saves, scores, or gates
 * progress — the wrapped activity keeps its own persistence semantics.
 */
export default function GuidedSimulationShell({
  title,
  step,
  stepNumber,
  stepCount,
  finished,
  feedback,
  onDemoTargetChange,
  children,
}: Props) {
  const stepId = step?.id ?? null;
  const [phaseState, setPhaseState] = useState<{
    stepId: string | null;
    phase: 'demonstrate' | 'guide';
  }>({ stepId, phase: 'demonstrate' });

  // Reset synchronously on a step transition, before the new controls can
  // receive input. A deferred effect can overwrite an already-clicked
  // handoff and leave the scene inert on a slow render.
  const phase = phaseState.stepId === stepId ? phaseState.phase : 'demonstrate';
  if (phaseState.stepId !== stepId) {
    setPhaseState({ stepId, phase: 'demonstrate' });
  }
  const setPhase = (nextPhase: 'demonstrate' | 'guide') => {
    setPhaseState({ stepId, phase: nextPhase });
  };

  useEffect(() => {
    if (!onDemoTargetChange) return;
    onDemoTargetChange(phase === 'demonstrate' && step ? (step.demoTargetId ?? null) : null);
  }, [onDemoTargetChange, phase, step]);

  const demonstrating = phase === 'demonstrate' && step !== null && !finished;
  const demonstrationText = demonstrating && step ? buildStepDemonstration(step) : '';
  const guideText =
    step && !finished
      ? buildStepNarration({
          title,
          steps: Array.from({ length: Math.max(1, stepCount) }, (_, index) =>
            index === stepNumber - 1 ? step : {},
          ),
          currentIndex: stepNumber - 1,
        })
      : '';
  const guidedFeedback = phase === 'guide' ? buildGuidedFeedback(step, feedback) : null;

  return (
    <div className="min-w-0">
      <div
        className="mb-4 rounded-xl border border-cyan-200 bg-cyan-50 p-4 sm:p-5"
        aria-label="Guided practice coach"
      >
        <p className="text-sm font-semibold uppercase tracking-wide text-cyan-900">
          Guided practice — learn it, then do it
        </p>
        {finished ? (
          <p className="mt-2 text-base leading-relaxed text-slate-800">
            You have worked through every step of this activity with the guide. You can repeat the
            activity below to strengthen your hands-on reasoning.
          </p>
        ) : step === null ? (
          <p className="mt-2 text-base leading-relaxed text-slate-800">
            Your guide is preparing the first demonstration. Watch how each step is done, then try
            it yourself.
          </p>
        ) : demonstrating ? (
          <div>
            <h3 className="mt-2 text-lg font-bold text-slate-900">
              Demonstration — {step.title ?? `Step ${stepNumber}`}
            </h3>
            {step.prompt && (
              <p className="mt-2 text-base leading-relaxed text-slate-800">{step.prompt}</p>
            )}
            <p className="mt-2 text-base leading-relaxed text-slate-800">{demonstrationText}</p>
            {demonstrationText && (
              <div className="mt-3">
                <WorkbookNarration
                  key={`demo-${step.id}`}
                  title="Listen to this demonstration"
                  text={demonstrationText}
                />
              </div>
            )}
            <p className="mt-3 text-sm text-slate-600">
              The activity is paused while you watch the demonstration.
            </p>
            <button
              type="button"
              className={`${buttonClass} mt-3 bg-cyan-800 text-white`}
              onClick={() => setPhase('guide')}
            >
              Your turn — try this step
            </button>
          </div>
        ) : (
          <div>
            <h3 className="mt-2 text-lg font-bold text-slate-900">
              Your turn — {step.title ?? `Step ${stepNumber}`} (step {stepNumber} of {stepCount})
            </h3>
            {guideText && (
              <div className="mt-3">
                <WorkbookNarration
                  key={`guide-${step.id}`}
                  title="Listen to this step"
                  text={guideText}
                />
              </div>
            )}
            <button
              type="button"
              className={`${buttonClass} mt-3 border border-cyan-800 bg-white text-cyan-900`}
              onClick={() => setPhase('demonstrate')}
            >
              Watch the demonstration again
            </button>
          </div>
        )}
        {guidedFeedback && (
          <div
            role="status"
            aria-live="polite"
            className={`mt-4 rounded-lg border p-4 text-base leading-relaxed ${
              feedback?.kind === 'safety'
                ? 'border-red-300 bg-red-50 text-red-950'
                : feedback?.kind === 'success'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                  : 'border-sky-300 bg-sky-50 text-sky-950'
            }`}
          >
            <strong className="mb-1 block">{guidedFeedback.heading}</strong>
            {guidedFeedback.message}
            {guidedFeedback.explanation && (
              <p className="mt-2">{guidedFeedback.explanation}</p>
            )}
          </div>
        )}
      </div>
      <div inert={demonstrating}>
        {children}
      </div>
      {demonstrating && (
        <p className="mt-2 text-sm text-slate-600">
          Finish the demonstration above to unlock this step.
        </p>
      )}
    </div>
  );
}
