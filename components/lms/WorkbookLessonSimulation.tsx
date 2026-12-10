'use client';

import { BOOKKEEPING_INSTRUCTOR } from '@/lib/lms/bookkeeping-workbook-contract';
import { useEffect, useState } from 'react';
import ScenarioSimulator from './ScenarioSimulator';
import WorkbookNarration from './WorkbookNarration';
import type { ScenarioSimulationConfig } from '@/lib/lms/scenario-simulation';

type Simulation = {
  id: string;
  type: string;
  title: string;
  position: string;
  completed: boolean;
  score?: number;
  attempts: number;
  data: ScenarioSimulationConfig;
};

/** Reuse the assigned lesson's authorized, server-scored lab inside its workbook. */
export default function WorkbookLessonSimulation({
  courseId,
  lessonId,
  readOnly,
}: {
  courseId: string;
  lessonId: string;
  readOnly: boolean;
}) {
  const [lab, setLab] = useState<Simulation | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (readOnly) return;
    const controller = new AbortController();
    setLab(null);
    setError('');
    const params = new URLSearchParams({ courseId, lessonId });
    void fetch(`/api/learner/interactions?${params}`, {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Lab unavailable');
        const body = await response.json();
        const simulation = body.interactions?.find(
          (item: Simulation) =>
            item.type === 'simulation' && item.data?.simulator === 'scenario-sim',
        );
        if (!simulation) throw new Error('Lab unavailable');
        if (!controller.signal.aborted) setLab(simulation);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('Your lesson lab could not be loaded. Your workbook answers are safe.');
      });
    return () => controller.abort();
  }, [courseId, lessonId, readOnly, retry]);

  return (
    <section
      aria-label="Workbook lesson lab"
      className="my-6 rounded-xl border border-slate-300 p-4"
    >
      <h3 className="text-xl font-bold">Practice the month-end bookkeeping lab</h3>
      {readOnly ? (
        <p className="mt-3">Scored lab practice is available in the learner’s own account.</p>
      ) : error ? (
        <div role="alert">
          <p>{error}</p>
          <button
            type="button"
            className="mt-3 min-h-12 rounded-lg border px-4 py-3"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry lab
          </button>
        </div>
      ) : lab ? (
        <>
          <WorkbookNarration
            guideName={BOOKKEEPING_INSTRUCTOR.name}
            text={`${lab.data.title}. ${lab.data.setting}. ${lab.data.instructions.join(' ')} ${lab.data.steps.map((step) => `${step.title}. ${step.prompt}`).join(' ')}`}
          />
          <ScenarioSimulator
            key={`${lessonId}:${lab.id}`}
            interaction={lab}
            courseId={courseId}
            lessonId={lessonId}
          />
        </>
      ) : (
        <p role="status" className="mt-3">
          Loading your assigned lesson lab…
        </p>
      )}
    </section>
  );
}
