'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import type {
  Hvac3dLabResponse,
  HvacSimulationRequest,
} from '@/lib/lms/hvac-simulation-types';

type Props = { courseId: string; lessonId: string };
type SaveError = { message: string; conflict: boolean; retryable: boolean };
type Action = HvacSimulationRequest['action'];

const endpoint = '/api/learner/hvac-simulations';
const buttonClass =
  'min-h-11 rounded-lg px-4 py-3 text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

const HvacCondenserLab3D = dynamic(() => import('./HvacCondenserLab3D'), {
  ssr: false,
  loading: () => (
    <p role="status" className="rounded-xl bg-slate-100 p-4">
      Loading the 3D condenser unit…
    </p>
  ),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLabResponse(value: unknown, lessonId: string): value is Hvac3dLabResponse {
  if (!isRecord(value) || value.success !== true) return false;
  const lab = value.lab;
  const progress = value.progress;
  if (!isRecord(lab) || !isRecord(progress)) return false;
  return (
    typeof lab.id === 'string' &&
    lab.lessonId === lessonId &&
    typeof lab.title === 'string' &&
    ['identify', 'gauges', 'capacitor', 'finished'].includes(String(lab.phase)) &&
    Array.isArray(lab.hotspots) &&
    Array.isArray(lab.valves) &&
    Array.isArray(lab.hoses) &&
    Array.isArray(lab.readings) &&
    isRecord(lab.capacitor) &&
    typeof lab.finished === 'boolean' &&
    (lab.score === null || typeof lab.score === 'number') &&
    Number.isInteger(progress.revision) &&
    Number(progress.revision) >= 0 &&
    Number.isInteger(progress.attemptCount) &&
    typeof progress.mastered === 'boolean' &&
    (progress.bestScore === null || typeof progress.bestScore === 'number') &&
    (progress.lastSavedAt === null || typeof progress.lastSavedAt === 'string')
  );
}

function requestId(): string {
  if (typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const phaseTitles = {
  identify: 'Step 1 of 3 — Identify the components on the unit',
  gauges: 'Step 2 of 3 — Connect the manifold gauges',
  capacitor: 'Step 3 of 3 — Test the run capacitor',
  finished: 'Lab complete',
} as const;

export function Hvac3dLab({ courseId, lessonId }: Props) {
  const [data, setData] = useState<Hvac3dLabResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<SaveError | null>(null);
  const [saveMessage, setSaveMessage] = useState('');
  const [selectedHose, setSelectedHose] = useState<string | null>(null);
  const pending = useRef<HvacSimulationRequest | null>(null);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);

  const load = useCallback(async () => {
    controller.current?.abort();
    const active = new AbortController();
    controller.current = active;
    const token = ++generation.current;
    pending.current = null;
    setLoading(true);
    setSaving(false);
    setError(null);
    setSaveMessage('');
    setData(null);
    setSelectedHose(null);
    try {
      const response = await fetch(`${endpoint}?${new URLSearchParams({ courseId, lessonId })}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: active.signal,
      });
      const payload: unknown = await response.json();
      if (token !== generation.current || active.signal.aborted) return;
      if (!response.ok || !isLabResponse(payload, lessonId)) {
        throw new Error(
          isRecord(payload) && typeof payload.error === 'string'
            ? payload.error
            : 'The 3D lab could not load. Try again.',
        );
      }
      setData(payload);
      setSaveMessage(
        payload.progress.lastSavedAt
          ? 'Saved progress restored.'
          : 'Your progress saves after each confirmed action.',
      );
    } catch (caught) {
      if (token !== generation.current || active.signal.aborted) return;
      setError({
        message:
          caught instanceof Error ? caught.message : 'The 3D lab could not load. Try again.',
        conflict: false,
        retryable: true,
      });
    } finally {
      if (token === generation.current && !active.signal.aborted) setLoading(false);
    }
  }, [courseId, lessonId]);

  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
      controller.current?.abort();
      pending.current = null;
    };
  }, [load]);

  const send = async (request: HvacSimulationRequest) => {
    const token = generation.current;
    const active = new AbortController();
    controller.current = active;
    setSaving(true);
    setError(null);
    setSaveMessage('Saving this action…');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
        signal: active.signal,
      });
      const payload: unknown = await response.json();
      if (token !== generation.current || active.signal.aborted) return;
      if (!response.ok) {
        setSaveMessage('This action has not been confirmed as saved.');
        setError({
          message:
            response.status === 409
              ? 'Your saved practice changed or the lesson was updated. Reload saved progress before continuing.'
              : isRecord(payload) && typeof payload.error === 'string'
                ? payload.error
                : 'We could not confirm this action. Retry the save or reload saved progress.',
          conflict: response.status === 409,
          retryable: response.status >= 500,
        });
        return;
      }
      if (!isLabResponse(payload, lessonId))
        throw new Error(
          'The server returned an incomplete result. Reload saved progress or retry this save.',
        );
      pending.current = null;
      setData(payload);
      setSaveMessage('Progress saved to your course.');
    } catch (caught) {
      if (token !== generation.current || active.signal.aborted) return;
      setSaveMessage('This action has not been confirmed as saved.');
      setError({
        message:
          caught instanceof Error && caught.message.includes('incomplete result')
            ? caught.message
            : 'The connection was interrupted. Retry this same action or reload saved progress to check its result.',
        conflict: false,
        retryable: true,
      });
    } finally {
      if (token === generation.current && !active.signal.aborted) setSaving(false);
    }
  };

  const apply = (action: Action) => {
    if (!data || saving || pending.current) return;
    const request: HvacSimulationRequest = {
      courseId,
      lessonId,
      simulationId: data.lab.id,
      expectedRevision: data.progress.revision,
      requestId: requestId(),
      action,
    };
    pending.current = request;
    void send(request);
  };

  if (loading)
    return (
      <section
        id="hvac-3d-lab"
        className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-base"
        aria-label="HVAC hands-on 3D lab"
        aria-busy="true"
      >
        <p role="status">Loading your hands-on 3D lab…</p>
      </section>
    );
  if (!data)
    return (
      <section
        id="hvac-3d-lab"
        className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-base"
        aria-label="HVAC hands-on 3D lab"
      >
        <p role="alert">{error?.message ?? 'The 3D lab is unavailable.'}</p>
        <button
          type="button"
          className={`${buttonClass} mt-4 bg-slate-900 text-white`}
          onClick={() => void load()}
        >
          Retry loading the 3D lab
        </button>
      </section>
    );

  const { lab, progress } = data;
  const disabled = saving || pending.current !== null;

  return (
    <section
      id="hvac-3d-lab"
      className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 text-base text-slate-900"
      aria-label="HVAC hands-on 3D lab"
      aria-busy={saving}
    >
      <header className="border-b border-slate-200 bg-white p-5 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <span className="rounded-full bg-cyan-100 px-3 py-1 text-sm font-semibold text-cyan-950">
            Hands-on 3D lab
          </span>
          <span className="text-sm text-slate-600">Work the equipment in the model</span>
        </div>
        <h2 className="text-2xl font-bold">{lab.title}</h2>
        <p className="mt-2 text-base leading-relaxed text-slate-700">{lab.objective}</p>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          Synthetic equipment and readings. Lab mastery records learning practice; it does not
          award physical training hours or an official certification.
        </p>
      </header>

      <div className="p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
          <p
            role="status"
            aria-live="polite"
            className={`text-base ${error ? 'text-red-800' : 'text-slate-700'}`}
          >
            {saveMessage}
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-base">
            <span>Attempts: {progress.attemptCount}</span>
            {progress.bestScore !== null && (
              <span>
                Best saved score: <strong>{progress.bestScore}%</strong>
              </span>
            )}
            {progress.mastered && <strong className="text-emerald-800">Mastery saved</strong>}
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-5 rounded-lg border border-amber-400 bg-amber-50 p-4">
            <p className="text-base font-medium text-amber-950">{error.message}</p>
            <div className="mt-3 flex flex-wrap gap-3">
              {error.retryable && !error.conflict && pending.current && (
                <button
                  type="button"
                  className={`${buttonClass} bg-slate-900 text-white`}
                  disabled={saving}
                  onClick={() => {
                    if (pending.current && !saving) void send(pending.current);
                  }}
                >
                  Retry save
                </button>
              )}
              <button
                type="button"
                className={`${buttonClass} border border-slate-400 bg-white text-slate-900`}
                disabled={saving}
                onClick={() => void load()}
              >
                Reload saved progress
              </button>
            </div>
          </div>
        )}

        <div className="grid min-w-0 gap-6 lg:grid-cols-2">
          <div className="min-w-0">
            <ErrorBoundary
              fallback={
                <p className="rounded-xl bg-slate-100 p-4">
                  The 3D view could not load on this device. Use the task buttons beside it to
                  complete the lab.
                </p>
              }
            >
              <HvacCondenserLab3D
                view={lab}
                selectedHose={selectedHose}
                disabled={disabled}
                onHotspot={(hotspotId) => apply({ type: 'hotspot', hotspotId })}
                onValve={(valveId) => {
                  if (!selectedHose) return;
                  apply({ type: 'attach-gauge', hoseId: selectedHose, valveId });
                  setSelectedHose(null);
                }}
              />
            </ErrorBoundary>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              Drag to rotate the unit. In step 1, select the numbered marker on the component
              named in the task. In step 2, pick a hose first, then select its service valve on
              the unit — the hose connects in the model and the gauges respond.
            </p>
            {lab.phase !== 'identify' && lab.readings.length > 0 && (
              <div className="mt-5">
                <h3 className="text-lg font-bold">Manifold readings</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  {lab.readings.map((reading) => (
                    <div
                      key={reading.id}
                      className="rounded-lg border border-slate-300 bg-slate-900 p-3 text-white"
                    >
                      <p className="text-sm text-slate-300">{reading.label}</p>
                      <p className="mt-1 text-xl font-bold">
                        {reading.value}
                        {reading.unit ? (
                          <span className="ml-1 text-sm font-semibold text-slate-300">
                            {reading.unit}
                          </span>
                        ) : null}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <h3 className="text-lg font-bold">{phaseTitles[lab.phase]}</h3>
            <p className="mt-3 whitespace-pre-line text-base leading-relaxed text-slate-700">
              {lab.scenario}
            </p>
            <label className="mt-6 block text-base font-semibold" htmlFor={`hvac-3d-progress-${lessonId}`}>
              {lab.finished
                ? 'Lab steps complete'
                : `Step ${lab.phaseNumber} of ${lab.phaseCount}`}
            </label>
            <progress
              id={`hvac-3d-progress-${lessonId}`}
              className="mt-2 h-3 w-full accent-cyan-700"
              max={lab.phaseCount}
              value={lab.finished ? lab.phaseCount : lab.phaseNumber - 1}
            >
              {lab.phaseNumber} of {lab.phaseCount}
            </progress>

            {lab.feedback && (
              <div
                role="status"
                aria-live="polite"
                className={`mt-5 rounded-lg border p-4 text-base leading-relaxed ${lab.feedback.kind === 'success' ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : lab.feedback.kind === 'safety' ? 'border-red-300 bg-red-50 text-red-950' : 'border-sky-300 bg-sky-50 text-sky-950'}`}
              >
                <strong className="mb-1 block">
                  {lab.feedback.kind === 'safety'
                    ? 'Safety stop'
                    : lab.feedback.kind === 'retry'
                      ? 'Review and try again'
                      : lab.feedback.kind === 'success'
                        ? 'Lab feedback'
                        : 'Lab note'}
                </strong>
                {lab.feedback.message}
              </div>
            )}

            {lab.phase === 'identify' && lab.prompt && (
              <div className="mt-6">
                <p className="text-base leading-relaxed">
                  Find the <strong>{lab.prompt.label}</strong> on the unit and select its marker.
                  Identified: {lab.identifiedCount} of {lab.hotspots.length}.
                </p>
                <div
                  role="group"
                  aria-label="Component markers"
                  className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3"
                >
                  {lab.hotspots.map((hotspot, index) => (
                    <button
                      key={hotspot.id}
                      type="button"
                      disabled={disabled || hotspot.identified}
                      onClick={() => apply({ type: 'hotspot', hotspotId: hotspot.id })}
                      className={`${buttonClass} border ${hotspot.identified ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-slate-300 bg-slate-50 text-slate-900 hover:border-cyan-600'}`}
                    >
                      {hotspot.identified ? `✓ ${hotspot.label}` : `Marker ${index + 1}`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {lab.phase === 'gauges' && (
              <div className="mt-6">
                <p className="text-base leading-relaxed">
                  Select a hose, then select the service valve it belongs on — on the unit or in
                  the list below it.
                </p>
                <div role="group" aria-label="Gauge hoses" className="mt-4 space-y-3">
                  {lab.hoses.map((hose) => (
                    <button
                      key={hose.hoseId}
                      type="button"
                      disabled={disabled || hose.attachedValveId !== null}
                      aria-pressed={selectedHose === hose.hoseId}
                      onClick={() => setSelectedHose(hose.hoseId)}
                      className={`${buttonClass} w-full border text-left ${hose.attachedValveId ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : selectedHose === hose.hoseId ? 'border-cyan-600 bg-cyan-50 text-slate-900' : 'border-slate-300 bg-slate-50 text-slate-900'}`}
                    >
                      <span
                        aria-hidden="true"
                        className="mr-2 inline-block h-3 w-3 rounded-full"
                        style={{ background: hose.color }}
                      />
                      {hose.attachedValveId
                        ? `${hose.label} — connected`
                        : selectedHose === hose.hoseId
                          ? `${hose.label} — now select its service valve`
                          : hose.label}
                    </button>
                  ))}
                </div>
                <div role="group" aria-label="Service valves" className="mt-4 space-y-3">
                  {lab.valves.map((valve) => (
                    <button
                      key={valve.id}
                      type="button"
                      disabled={disabled || !selectedHose}
                      onClick={() => {
                        if (!selectedHose) return;
                        apply({ type: 'attach-gauge', hoseId: selectedHose, valveId: valve.id });
                        setSelectedHose(null);
                      }}
                      className={`${buttonClass} w-full border border-slate-300 bg-slate-50 text-left text-slate-900 hover:border-cyan-600 disabled:opacity-50`}
                    >
                      {valve.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {lab.phase === 'capacitor' && (
              <div className="mt-6">
                <p className="text-base leading-relaxed">
                  The run capacitor is rated <strong>{lab.capacitor.nameplateMicrofarads} µF</strong>{' '}
                  (±{lab.capacitor.tolerancePercent}%). Work the test in order at the capacitor in
                  the electrical compartment.
                </p>
                <div className="mt-4 space-y-3">
                  {lab.capacitor.steps.map((step) => (
                    <button
                      key={step.id}
                      type="button"
                      disabled={disabled || step.done}
                      onClick={() =>
                        apply({
                          type: 'measure',
                          componentId: lab.capacitor.componentId,
                          step: step.id,
                        })
                      }
                      className={`${buttonClass} w-full border text-left ${step.done ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-slate-300 bg-slate-50 text-slate-900 hover:border-cyan-600'}`}
                    >
                      {step.done ? `✓ ${step.label}` : step.label}
                    </button>
                  ))}
                </div>
                {lab.capacitor.measuredMicrofarads !== null && (
                  <p role="status" className="mt-4 rounded-lg bg-slate-900 p-4 text-white">
                    Meter reading: <strong>{lab.capacitor.measuredMicrofarads} µF</strong> —
                    nameplate {lab.capacitor.nameplateMicrofarads} µF.
                  </p>
                )}
                {lab.capacitor.verdictOptions && (
                  <div role="group" aria-label="Capacitor verdict" className="mt-4 space-y-3">
                    {lab.capacitor.verdictOptions.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          apply({
                            type: 'measure',
                            componentId: lab.capacitor.componentId,
                            step: 'verdict',
                            verdict: option.id,
                          })
                        }
                        className={`${buttonClass} w-full border border-slate-300 bg-slate-50 text-left text-slate-900 hover:border-cyan-600`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {lab.finished && (
              <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-5">
                <h4 className="text-xl font-bold">
                  {lab.passed ? '3D lab mastered' : 'Attempt complete'}
                </h4>
                {lab.score !== null && (
                  <p className="mt-2 text-base">
                    This attempt: <strong>{lab.score}%</strong>
                  </p>
                )}
                <p className="mt-3 text-base leading-relaxed">
                  {lab.passed
                    ? 'Your practice result is saved. You can repeat the lab to strengthen your hands-on sequence.'
                    : 'Review the feedback, then practice the lab again. Your best saved result is retained.'}
                </p>
              </div>
            )}

            <button
              type="button"
              disabled={disabled || lab.feedback === null}
              onClick={() => apply({ type: 'reset' })}
              className={`${buttonClass} mt-6 w-full border border-slate-300 bg-white text-slate-800`}
            >
              {lab.finished ? 'Practice again' : 'Restart this lab'}
            </button>
            <p className="mt-2 text-sm text-slate-600">
              Restarting preserves your best saved score and mastery.
            </p>
          </div>
        </div>

        {lab.sources.length > 0 && (
          <details className="mt-6 rounded-lg border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer text-base font-semibold focus-visible:ring-2 focus-visible:ring-cyan-600">
              Reference material
            </summary>
            <ul className="mt-3 space-y-2">
              {lab.sources.map((source) => (
                <li key={source.url}>
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="break-words text-base text-blue-800 underline underline-offset-2"
                  >
                    {source.label}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}

export default Hvac3dLab;
