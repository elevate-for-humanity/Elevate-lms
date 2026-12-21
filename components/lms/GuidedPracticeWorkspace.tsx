'use client';

import { useState } from 'react';
import { CheckCircle2, Loader2, PenLine } from 'lucide-react';
import LinkedLearningText from './LinkedLearningText';
import type { GuidedPracticeInteraction } from '@/lib/lms/guided-practice';

type Props = {
  interaction: GuidedPracticeInteraction;
  courseId: string;
  lessonId: string;
};

/**
 * In-lesson guided-practice workspace for one exercise. Shows the worked
 * example first (rendered by the parent card), then one entry per
 * instruction step plus the deliverable entry, and saves through the
 * existing /api/learner/interactions endpoint — the same path knowledge
 * checks use — as a 'guided-practice' interaction_progress row.
 * Previously saved entries arrive in interaction.data.savedAnswers, so a
 * returning student sees their work exactly as they left it.
 */
export default function GuidedPracticeWorkspace({ interaction, courseId, lessonId }: Props) {
  const { steps, expectedArtifact, savedAnswers } = interaction.data;
  const entryCount = Math.max(1, steps.length + (expectedArtifact ? 1 : 0));
  const initialEntries = Array.from(
    { length: entryCount },
    (_, index) => savedAnswers[index] ?? '',
  );
  const [entries, setEntries] = useState<string[]>(initialEntries);
  const [saving, setSaving] = useState(false);
  const [completed, setCompleted] = useState(interaction.completed);
  const [statusMessage, setStatusMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  async function save() {
    setSaving(true);
    setSaveError('');
    setStatusMessage('');
    try {
      const response = await fetch('/api/learner/interactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId,
          lessonId,
          interactionId: interaction.id,
          interactionType: 'guided-practice',
          responses: entries,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? 'Your work could not be saved');
      const attempt = body.attempt;
      setCompleted(attempt?.completed === true);
      setStatusMessage(
        attempt?.completed
          ? 'Guided practice complete — your work is saved.'
          : 'Draft saved. Add your work to every step to complete this practice.',
      );
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Your work could not be saved');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-cyan-200 bg-cyan-50/50 p-4">
      <div className="flex items-center gap-2">
        <PenLine className="h-4 w-4 text-cyan-800" aria-hidden="true" />
        <h4 className="font-semibold text-slate-900">Your turn — show your work</h4>
        {completed ? (
          <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-800">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Complete
          </span>
        ) : null}
      </div>
      <div className="mt-3 space-y-4">
        {steps.map((step, index) => (
          <div key={index}>
            <label
              className="block text-sm font-semibold text-slate-800"
              htmlFor={`${interaction.id}-step-${index}`}
            >
              Step {index + 1}: <LinkedLearningText text={step} />
            </label>
            <textarea
              id={`${interaction.id}-step-${index}`}
              value={entries[index] ?? ''}
              onChange={(event) =>
                setEntries((current) => {
                  const next = [...current];
                  next[index] = event.target.value;
                  return next;
                })
              }
              rows={3}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900"
              placeholder="Write your work for this step…"
            />
          </div>
        ))}
        {expectedArtifact ? (
          <div>
            <label
              className="block text-sm font-semibold text-slate-800"
              htmlFor={`${interaction.id}-deliverable`}
            >
              Deliverable: <LinkedLearningText text={expectedArtifact} />
            </label>
            <textarea
              id={`${interaction.id}-deliverable`}
              value={entries[steps.length] ?? ''}
              onChange={(event) =>
                setEntries((current) => {
                  const next = [...current];
                  next[steps.length] = event.target.value;
                  return next;
                })
              }
              rows={3}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900"
              placeholder="Enter your finished deliverable…"
            />
          </div>
        ) : null}
        {steps.length === 0 && !expectedArtifact ? (
          <div>
            <label
              className="block text-sm font-semibold text-slate-800"
              htmlFor={`${interaction.id}-work`}
            >
              Your work
            </label>
            <textarea
              id={`${interaction.id}-work`}
              value={entries[0] ?? ''}
              onChange={(event) =>
                setEntries((current) => {
                  const next = [...current];
                  next[0] = event.target.value;
                  return next;
                })
              }
              rows={3}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-900"
              placeholder="Write your work here…"
            />
          </div>
        ) : null}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-cyan-800 px-4 py-2 font-bold text-white disabled:opacity-40"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {saving ? 'Saving…' : 'Save my work'}
        </button>
        {statusMessage ? (
          <p role="status" className="text-sm font-semibold text-emerald-900">
            {statusMessage}
          </p>
        ) : null}
      </div>
      {saveError ? (
        <p role="alert" className="mt-2 text-sm font-semibold text-red-700">
          {saveError}
        </p>
      ) : null}
    </div>
  );
}
