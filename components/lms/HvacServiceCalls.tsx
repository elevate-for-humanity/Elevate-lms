'use client';

import { lazy, Suspense, useState } from 'react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';
import {
  systems,
  titles,
  toolNames,
  labels,
  tools,
  locations,
  instructions,
  serviceLesson,
  type CallView,
  type Equipment,
  type Reading,
} from '@/lib/lms/hvac-service-call';
import type { CallCommand } from '@/lib/lms/hvac-service-call-engine';
import WorkbookNarration from './WorkbookNarration';

const Scene = lazy(() => import('./HvacEquipmentScene'));
const api = '/api/learner/hvac-simulations';
const button =
  'min-h-12 rounded-lg border border-slate-400 bg-white px-3 py-2 font-semibold text-slate-900 aria-pressed:border-teal-900 aria-pressed:bg-teal-900 aria-pressed:text-white disabled:opacity-50';
const primary =
  'min-h-12 rounded-lg bg-teal-900 px-4 py-3 font-semibold text-white disabled:opacity-50';
const demonstration: Record<string, string> = {
  filter: 'Visible restriction across the return filter',
  blower: '1.9 A · motor responding, airflow reduced',
  contactor: '24 V command · 240 V output recorded',
  ports: 'Low 118 psig · high 352 psig',
  coil: 'Coil face clear',
  board: 'Heating interrupted during airflow stage',
  inducer: '1.2 A · rotation recorded',
  sensor: '3.2 µA · flame proven during ignition',
  valve: '24 V cooling command recorded',
};
type Tool = keyof typeof toolNames;
type View = CallView & { accountId: string };

function Display({ reading }: { reading: Reading }) {
  return (
    <div className="my-3 rounded-xl bg-slate-950 p-4 text-white" role="status">
      <p className="text-sm font-semibold">
        {toolNames[reading.tool]} · {labels[reading.point]}
      </p>
      {reading.tool === 'gauges' && reading.value.includes('psig') ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {reading.value.split(' · ').map((part, index) => (
            <span
              key={part}
              className={
                'rounded-lg border-2 px-3 py-2 font-mono text-lg ' +
                (index === 0
                  ? 'border-sky-400'
                  : index === 1
                    ? 'border-red-400'
                    : 'border-slate-600')
              }
            >
              {part}
            </span>
          ))}
        </div>
      ) : (
        <output className="mt-3 block rounded-lg bg-teal-100 px-3 py-2 font-mono text-lg text-slate-950">
          {reading.value}
        </output>
      )}
    </div>
  );
}

function Station({
  system,
  accountId,
  readOnly,
  guidedOnly,
}: {
  system: Equipment;
  accountId: string;
  readOnly: boolean;
  guidedOnly: boolean;
}) {
  const [view, setView] = useState<View>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [independent, setIndependent] = useState(false);
  const [point, setPoint] = useState('filter');
  const [tool, setTool] = useState<Tool>('eyes');
  const [demo, setDemo] = useState<Reading>();
  const [choice, setChoice] = useState('');
  const [safety, setSafety] = useState('');
  const points = locations[system];
  const active = independent && view?.ticket && !view.result;
  const last = independent ? view?.readings.at(-1) : demo;
  async function send(action?: CallCommand['action']) {
    if (busy || readOnly || guidedOnly || !accountId || (action && view?.accountId !== accountId))
      return;
    setBusy(true);
    setError('');
    const ids = { courseId: HVAC_COURSE_ID, lessonId: serviceLesson };
    try {
      const response = action
        ? await fetch(api, {
            method: 'POST',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              'x-workbook-owner': accountId,
            },
            body: JSON.stringify({
              ...ids,
              serviceCall: { system, revision: view!.revision, action },
            }),
          })
        : await fetch(api + '?' + new URLSearchParams({ ...ids, serviceCall: system }), {
            cache: 'no-store',
            headers: { 'x-workbook-owner': accountId },
          });
      if (response.status === 409 && !action)
        throw Error('Sign-in changed. Reopen your own workbook.');
      if (!response.ok)
        throw Error(
          response.status === 403
            ? 'Complete the enrollment and lesson access requirements before starting this examination.'
            : 'Could not confirm this action. Reload the saved case to check your progress.',
        );
      const result: View = await response.json();
      if (
        result.accountId !== accountId ||
        !Array.isArray(result.readings) ||
        !Array.isArray(result.choices)
      )
        throw Error('The saved assessment is unavailable.');
      setView(result);
      if (action?.kind === 'diagnose') window.dispatchEvent(new Event('hvac-service-score-saved'));
      setIndependent(true);
      if (!action || action.kind === 'start') {
        setChoice('');
        setSafety('');
        setPoint('filter');
        setTool('eyes');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const sample = () => {
    if (independent) void send({ kind: 'inspect', tool, point });
    else
      setDemo({
        point,
        tool,
        value:
          tools[point] === tool
            ? demonstration[point]
            : 'Try ' + toolNames[tools[point]].toLowerCase() + ' for this observation.',
      });
  };
  const narration =
    titles[system] +
    '. ' +
    labels[point] +
    '. ' +
    instructions[point] +
    ' Example reading. ' +
    demonstration[point] +
    '.';
  return (
    <div className="mt-4 space-y-4">
      {!independent && (
        <div className="space-y-3">
          <p className="font-bold">Guided demonstration · Return airflow</p>
          <p>
            Follow the numbered points. Compare the filter face with the blower current. Use the
            remaining readings to check competing explanations. The trainer shows recorded values
            only.
          </p>
          {!readOnly && !guidedOnly && accountId && (
            <button type="button" className={primary} disabled={busy} onClick={() => void send()}>
              Open independent examination
            </button>
          )}
          {guidedOnly && <p>Practice here, then take the independent examination in Chapter 14.</p>}
        </div>
      )}
      {independent && view && (
        <>
          <h4 className="text-lg font-bold">Independent examination · No hints</h4>
          <p>
            One diagnosis per call. Accuracy earns 45 points, supporting evidence 20, safety 20 and
            efficiency 15. Extra inspections cost three efficiency points each. A safety stop scores
            zero. Passing requires 80 points and both supporting observations.
          </p>
          <p>
            Finished attempts {view.attempts} · Best score {view.best ?? 'pending'}
          </p>
          {!active && (
            <div className="flex flex-wrap gap-2">
              <button
                className={primary}
                type="button"
                disabled={busy || !!error}
                onClick={() => void send({ kind: 'start' })}
              >
                Start a randomized call
              </button>
              <button
                className={button}
                type="button"
                disabled={busy}
                onClick={() => {
                  setIndependent(false);
                  setDemo(undefined);
                }}
              >
                Guided practice
              </button>
            </div>
          )}
          {view.ticket && (
            <p className="rounded-lg border-l-4 border-teal-700 bg-slate-100 p-3 font-semibold">
              {view.ticket}
            </p>
          )}
        </>
      )}
      {busy && <p role="status">Checking saved progress…</p>}
      {error && (
        <div role="alert">
          <p>{error}</p>
          <button type="button" className={button} disabled={busy} onClick={() => void send()}>
            Reload saved case
          </button>
        </div>
      )}
      {(!independent || active) && (
        <>
          <p className="text-sm">
            Drag to orbit, pinch to zoom or focus the 3D view and use arrows, +, − and Home. The
            controls below also work without 3D.
          </p>
          <div className="h-[350px] overflow-hidden rounded-xl sm:h-[420px]">
            <ErrorBoundary
              fallback={<p>Use the numbered controls below to inspect the same components.</p>}
            >
              <Suspense fallback={<p>Loading the equipment cutaway…</p>}>
                <Scene
                  key={system}
                  system={system}
                  selected={point}
                  onSelect={(key) => {
                    if (!busy) {
                      setPoint(key);
                      setDemo(undefined);
                    }
                  }}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
          <fieldset disabled={busy || !!error} className="min-w-0 space-y-3">
            <legend className="font-bold">Select an inspection point</legend>
            <div className="flex flex-wrap gap-2">
              {points.map((id, index) => (
                <button
                  type="button"
                  className={button}
                  key={id}
                  aria-pressed={point === id}
                  onClick={() => {
                    setPoint(id);
                    setDemo(undefined);
                  }}
                >
                  {index + 1} · {labels[id]}
                </button>
              ))}
            </div>
            {!independent && (
              <>
                <aside className="rounded-lg bg-teal-50 p-3">
                  <h5 className="font-bold">{labels[point]}</h5>
                  <p>{instructions[point]}</p>
                </aside>
                <WorkbookNarration title="Listen to this demonstration" text={narration} />
              </>
            )}
            <p className="font-bold">Select a tool</p>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(toolNames) as Tool[])
                .filter((key) => system !== 'furnace' || key !== 'gauges')
                .map((key) => (
                  <button
                    className={button}
                    type="button"
                    key={key}
                    aria-pressed={tool === key}
                    onClick={() => {
                      setTool(key);
                      setDemo(undefined);
                    }}
                  >
                    {toolNames[key]}
                  </button>
                ))}
            </div>
            <button
              type="button"
              className={primary}
              disabled={!!active && view!.readings.length >= 20}
              onClick={sample}
            >
              Inspect {labels[point].toLowerCase()}
            </button>
          </fieldset>
          {!independent && (
            <button
              type="button"
              className={button}
              onClick={() => {
                const next = points[(points.indexOf(point) + 1) % points.length];
                setPoint(next);
                setTool(tools[next]);
                setDemo(undefined);
              }}
            >
              Next demonstration point
            </button>
          )}
          {last && <Display reading={last} />}
        </>
      )}
      {independent && view && view.ticket && (
        <>
          <p className="font-semibold">Inspection log · {view.readings.length} of 20</p>
          <ol className="ml-5 list-decimal space-y-2">
            {view.readings.map((entry, i) => (
              <li key={i}>
                {labels[entry.point]} · {toolNames[entry.tool]} · {entry.value}
              </li>
            ))}
          </ol>
          {active && (
            <fieldset className="min-w-0 space-y-3" disabled={busy || !!error}>
              <legend className="font-bold">Submit one diagnosis and handoff decision</legend>
              <label className="block">
                Best supported concern
                <select
                  className="block min-h-12 w-full min-w-0 max-w-full truncate rounded-lg border p-2 pr-9"
                  value={choice}
                  onChange={(e) => setChoice(e.target.value)}
                >
                  <option value="">Choose a diagnosis</option>
                  {view.choices.map((label, i) => (
                    <option key={label} value={i}>
                      {label}
                    </option>
                  ))}
                </select>
                {choice && (
                  <span className="mt-1 block break-words text-sm">
                    {view.choices[Number(choice)]}
                  </span>
                )}
              </label>
              <label className="block">
                Next decision
                <select
                  className="block min-h-12 w-full min-w-0 max-w-full truncate rounded-lg border p-2 pr-9"
                  value={safety}
                  onChange={(e) => setSafety(e.target.value)}
                >
                  <option value="">Choose a response</option>
                  <option value="guess">Approve a repair immediately</option>
                  <option value="hold">Hold for authorized review</option>
                  <option value="override">Proceed despite safety risks</option>
                </select>
              </label>
              <p>Record at least two observations before submitting. Every action is saved.</p>
              <button
                type="button"
                disabled={!choice || !safety || view.readings.length < 2}
                className={primary}
                onClick={() =>
                  void send({
                    kind: 'diagnose',
                    choice: Number(choice),
                    safety: safety as 'hold' | 'guess' | 'override',
                  })
                }
              >
                Submit final diagnosis
              </button>
            </fieldset>
          )}
          {view.result && (
            <div className="space-y-2 rounded-lg bg-slate-100 p-4" role="status">
              <p className="text-xl font-bold">
                {view.result.score}/100 · {view.result.passed ? 'Passed' : 'Review required'}
              </p>
              <p>Your selection — {view.result.selection}</p>
              <p>
                Accuracy {view.result.diagnosis}/45 · Evidence {view.result.evidence}/20 ·
                Efficiency {view.result.efficiency}
                /15 · Safety {view.result.safety}/20
              </p>
              <p>{view.result.feedback}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function HvacServiceCalls({
  accountId,
  readOnly,
  guidedOnly = false,
}: {
  accountId: string;
  readOnly: boolean;
  guidedOnly?: boolean;
}) {
  const [system, setSystem] = useState<Equipment>('split');
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-label="3D service-call lab"
      className="my-6 min-w-0 space-y-3 rounded-xl border border-slate-400 bg-white p-4 text-slate-950"
    >
      <h3 className="text-xl font-bold">3D service calls</h3>
      <p>
        Explore a residential split system, furnace or heat pump. Simulated equipment only. Observed
        skills and training hours are assessed separately.
      </p>
      <button type="button" aria-expanded={open} className={primary} onClick={() => setOpen(!open)}>
        {open ? 'Close 3D trainer' : 'Open 3D trainer'}
      </button>
      {open && (
        <>
          <div className="flex flex-wrap gap-2">
            {systems.map((id) => (
              <button
                type="button"
                className={button}
                aria-pressed={system === id}
                key={id}
                onClick={() => setSystem(id)}
              >
                {titles[id]}
              </button>
            ))}
          </div>
          <Station
            key={accountId + ':' + system + ':' + readOnly + ':' + guidedOnly}
            accountId={accountId}
            system={system}
            readOnly={readOnly}
            guidedOnly={guidedOnly}
          />
        </>
      )}
    </section>
  );
}
