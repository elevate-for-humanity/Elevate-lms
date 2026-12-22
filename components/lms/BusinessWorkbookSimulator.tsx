'use client';

import { lazy, Suspense, useId, useRef, useState } from 'react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { LearningPreview } from '@/components/lms/LearningWorkspace';
import {
  businessWorkbookPractice,
  checkBusinessWorkbookPractice,
  validPracticeUnits,
} from '@/lib/lms/business-workbook-practice';

const BusinessStation3D = lazy(() => import('./BusinessStation3D'));

type Props = {
  workbookSlug: string;
  sectionNumber: number;
  sectionTitle?: string;
  readOnly?: boolean;
  visible?: boolean;
  onRecord?: (record: string) => Promise<boolean>;
};

/** Workbook calls should key this component by section ID, as with other labs.
 * Saved evidence uses the caller's existing authenticated/versioned workbook path. */
export default function BusinessWorkbookSimulator(props: Props) {
  const task = businessWorkbookPractice(props.workbookSlug, props.sectionNumber);
  return task ? <TransferPractice key={task.id} {...props} task={task} /> : null;
}

function TransferPractice({
  task,
  readOnly = false,
  visible = true,
  onRecord,
}: Props & { task: NonNullable<ReturnType<typeof businessWorkbookPractice>> }) {
  const prefix = useId();
  const [moved, setMoved] = useState(0);
  const [answers, setAnswers] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const [show3D, setShow3D] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const lock = useRef(false);
  const checks = checkBusinessWorkbookPractice(task, moved, answers);
  const transferMatches = moved === task.requiredUnits;
  const passing = transferMatches && checks.every(Boolean);
  const changeTransfer = (units: number) => {
    if (lock.current || !validPracticeUnits(units, task)) return;
    setMoved(units);
    setChecked(false);
    setStatus('');
  };
  const summary = `Bookkeeping simulation: ${task.title}\nSource case: ${task.brief}\nTransfer: ${moved} × ${task.unitLabel}\n${task.fields.map((field, index) => `${field.label}: ${answers[index] ?? ''}`).join('\n')}\nSelf-check: ${passing ? 'Matches this fictional case' : 'Corrections still needed'}\nMy supporting explanation: ${reason.trim()}\nFormative practice only; no financial posting, course grade, hours or instructor approval.`;
  if (!visible) return null;
  return (
    <section
      className="my-6 space-y-4 rounded-xl border border-teal-700 bg-teal-50 p-5"
      aria-label={`${task.title} simulation`}
    >
      <p className="text-sm font-bold text-teal-900">Interactive accounting practice</p>
      <h4 className="text-xl font-bold">{task.title}</h4>
      <p className="leading-7">{task.brief}</p>
      <p>
        Each block represents {task.unitLabel}. Select a source block to move one unit; select a
        destination block to undo one unit. The buttons below perform the same actions.
      </p>
      <button
        type="button"
        aria-expanded={show3D}
        className="min-h-12 rounded border border-slate-600 bg-white px-4 py-2 font-semibold"
        onClick={() => setShow3D((open) => !open)}
      >
        {show3D ? 'Close accounting model' : 'Explore accounting model in 3D'}
      </button>
      <LearningPreview>
        <section
          className="space-y-3 rounded-xl border border-slate-300 bg-white p-4"
          aria-label="Accounting transfer preview"
        >
          <h5 className="font-bold">{task.title} — live transfer model</h5>
          <p>Each block represents {task.unitLabel}. These are fictional practice values.</p>
          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt>{task.sourceLabel} blocks remaining</dt>
              <dd>
                <output aria-label="Source blocks remaining" className="text-xl font-bold">
                  {task.maxUnits - moved}
                </output>
              </dd>
            </div>
            <div>
              <dt>{task.targetLabel} blocks transferred</dt>
              <dd>
                <output aria-label="Destination blocks transferred" className="text-xl font-bold">
                  {moved}
                </output>
              </dd>
            </div>
          </dl>
          {show3D ? (
            <ErrorBoundary
              fallback={
                <p role="status">
                  The 3D view could not load. Continue with the transfer controls in Instructions
                  &amp; activities.
                </p>
              }
            >
              <Suspense fallback={<p role="status">Loading accounting model…</p>}>
                <BusinessStation3D
                  sourceLabel={task.sourceLabel}
                  targetLabel={task.targetLabel}
                  maxUnits={task.maxUnits}
                  movedUnits={moved}
                  unitLabel={task.unitLabel}
                  disabled={saving}
                  onMove={changeTransfer}
                />
              </Suspense>
            </ErrorBoundary>
          ) : (
            <p>
              Open the accounting model from the activity controls to explore this transfer in 3D.
              The task controls work with or without 3D.
            </p>
          )}
        </section>
      </LearningPreview>
      <div className="rounded-lg border border-slate-400 bg-white p-4">
        <p role="status" aria-live="polite">
          {task.sourceLabel}: {task.maxUnits - moved} blocks. {task.targetLabel}: {moved} blocks.
        </p>
        <div className="mt-3 flex flex-wrap gap-3">
          <button
            type="button"
            className="min-h-12 rounded bg-slate-900 px-4 py-2 font-bold text-white disabled:opacity-50"
            disabled={saving || moved >= task.maxUnits}
            onClick={() => changeTransfer(moved + 1)}
          >
            Transfer one block
          </button>
          <button
            type="button"
            className="min-h-12 rounded border border-slate-600 px-4 py-2 font-semibold disabled:opacity-50"
            disabled={saving || moved === 0}
            onClick={() => changeTransfer(moved - 1)}
          >
            Return one block
          </button>
          <button
            type="button"
            className="min-h-12 rounded border border-slate-600 px-4 py-2 font-semibold disabled:opacity-50"
            disabled={saving}
            onClick={() => {
              changeTransfer(0);
              setAnswers([]);
              setReason('');
            }}
          >
            Reset practice
          </button>
        </div>
      </div>
      <fieldset className="space-y-3">
        <legend className="font-bold">Calculate from the source case</legend>
        {task.fields.map((field, index) => (
          <label htmlFor={`${prefix}-${field.id}`} key={field.id} className="block font-semibold">
            {field.label}
            <input
              id={`${prefix}-${field.id}`}
              type="number"
              inputMode="decimal"
              step="0.01"
              value={answers[index] ?? ''}
              disabled={saving}
              className="mt-1 block min-h-12 w-full rounded border border-slate-500 bg-white p-3"
              onChange={(event) => {
                if (lock.current) return;
                const value = event.target.value;
                setAnswers((previous) => {
                  const next = [...previous];
                  next[index] = value;
                  return next;
                });
                setChecked(false);
                setStatus('');
              }}
            />
          </label>
        ))}
      </fieldset>
      <label htmlFor={`${prefix}-reason`} className="block font-semibold">
        Explain the accounts and source evidence
        <textarea
          id={`${prefix}-reason`}
          className="mt-1 block w-full rounded border border-slate-500 bg-white p-3"
          rows={4}
          maxLength={1800}
          value={reason}
          disabled={saving}
          onChange={(event) => {
            if (!lock.current) {
              setReason(event.target.value);
              setStatus('');
            }
          }}
        />
      </label>
      <button
        type="button"
        className="min-h-12 rounded bg-teal-900 px-4 py-2 font-bold text-white disabled:opacity-50"
        disabled={saving || task.fields.some((_, index) => !answers[index]?.trim())}
        onClick={() => setChecked(true)}
      >
        Check accounting practice
      </button>
      {checked && (
        <div role="status" className="space-y-2 rounded border border-slate-400 bg-white p-4">
          <p className="font-bold">
            {passing
              ? 'Your transfer and figures match this fictional case.'
              : 'Review the transfer and figures, then retry.'}
          </p>
          <p>
            {transferMatches
              ? 'Transfer matches the source document.'
              : 'Transfer does not yet match the source document.'}
          </p>
          {task.fields.map((field, index) => (
            <p key={field.id}>
              {field.label}:{' '}
              {checks[index] ? 'Matches your transfer.' : 'Recalculate from your transfer.'}
            </p>
          ))}
          <p>{task.explanation}</p>
        </div>
      )}
      {onRecord && (
        <button
          type="button"
          className="min-h-12 rounded border border-teal-900 bg-white px-4 py-2 font-bold disabled:opacity-50"
          disabled={readOnly || saving || !checked || reason.trim().length < 20}
          onClick={async () => {
            if (readOnly || lock.current || !checked || reason.trim().length < 20) return;
            lock.current = true;
            setSaving(true);
            setStatus('');
            try {
              setStatus(
                (await onRecord(summary))
                  ? 'Accounting attempt saved in your workbook.'
                  : 'Accounting attempt could not be saved. Your work remains here; retry.',
              );
            } catch {
              setStatus('Accounting attempt could not be saved. Your work remains here; retry.');
            } finally {
              lock.current = false;
              setSaving(false);
            }
          }}
        >
          Add accounting attempt to workbook
        </button>
      )}
      {status && (
        <p role="status" aria-live="polite">
          {status}
        </p>
      )}
      <p className="text-sm leading-6">
        This is fictional formative practice. Instructor feedback and formal assessments remain
        separate. No transaction, attendance hour or practical competency is posted. Explain your
        work before saving; corrections may be saved for review.
      </p>
    </section>
  );
}
