'use client';

import { useState } from 'react';
import exercise from '@/content/hvac-sims/sim-09.json';
import WorkbookNarration from './WorkbookNarration';

type Step = {
  prompt: string;
  feedback?: string;
  options: { label: string; next: string; correct?: boolean }[];
};
const steps: Record<string, Step> = exercise.steps;

export default function HvacRecoveryCase() {
  const [id, setId] = useState(exercise.entryStep);
  const [corrections, setCorrections] = useState(0);
  const step = steps[id];
  const complete = id === exercise.passingStep;
  const question = step.options.some((option) => option.correct);
  const narration = [
    ...(id === exercise.entryStep
      ? [exercise.system, exercise.complaint, ...exercise.initialData]
      : []),
    step.prompt,
    ...step.options.map((option) => option.label),
    step.feedback,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      aria-label="Chapter 9 refrigerant recovery case"
      className="my-6 min-w-0 space-y-4 rounded-xl border border-slate-300 p-4 text-slate-900"
    >
      <h3 className="text-xl font-bold">{exercise.title}</h3>
      <p>
        Chapter 9 · Ungraded table practice. This fictional review does not authorize equipment
        work, record hours or award certification. Leaving this chapter resets the exercise.
      </p>
      <h4 className="font-bold">{exercise.system}</h4>
      <p>{exercise.complaint}</p>
      <ul className="ml-5 list-disc space-y-2">
        {exercise.initialData.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
      <nav
        aria-label="Federal references for the recovery case"
        className="flex flex-wrap gap-x-4 gap-y-2"
      >
        {exercise.sources.map((source) => (
          <a
            key={source.url}
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-blue-800 underline"
          >
            {source.label}
          </a>
        ))}
      </nav>
      <div
        aria-live="polite"
        aria-atomic="true"
        className={
          question || complete ? 'rounded-lg bg-blue-50 p-4' : 'rounded-lg bg-amber-50 p-4'
        }
      >
        <h4 className="font-bold">{step.prompt}</h4>
        {step.feedback && <p className="mt-2">{step.feedback}</p>}
        {complete && <p className="mt-2">Decisions reviewed 4 of 4 · Corrections {corrections}</p>}
      </div>
      <div className="space-y-2">
        {step.options.map((option) => (
          <button
            type="button"
            key={id + option.label}
            className="min-h-12 w-full rounded-lg border border-slate-500 p-3 text-left font-semibold hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-blue-700"
            onClick={() => {
              if (question && !option.correct) setCorrections((count) => count + 1);
              setId(option.next);
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
      <WorkbookNarration title="Listen to this case step" text={narration} />
      <button
        type="button"
        className="min-h-12 rounded-lg bg-blue-800 px-4 py-3 font-semibold text-white"
        onClick={() => {
          setId(exercise.entryStep);
          setCorrections(0);
        }}
      >
        Restart recovery case
      </button>
    </section>
  );
}
