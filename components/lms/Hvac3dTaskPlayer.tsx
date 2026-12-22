'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type {
  Hvac3dAction,
  Hvac3dScenePart,
  Hvac3dSceneRenderProps,
  Hvac3dTaskPrompt,
  Hvac3dTaskRequest,
  Hvac3dTaskResponse,
  Hvac3dTaskView,
  HvacSimulationFeedback,
} from '@/lib/lms/hvac-3d-task-types';

/**
 * Observational snapshot of the player's current view, for guide layers
 * (see GuidedSimulationShell). Carries only what the client view already
 * exposes — never answer keys — and reporting it changes nothing about
 * task state, scoring, or saving.
 */
export type Hvac3dPlayerState = {
  title: string;
  task: Hvac3dTaskPrompt | null;
  taskNumber: number;
  taskCount: number;
  finished: boolean;
  passed: boolean;
  feedback: HvacSimulationFeedback | null;
  sceneParts: Hvac3dScenePart[];
};

type Props = {
  courseId: string;
  lessonId: string;
  /**
   * The Tier-2 definition id for this lesson. When supplied it is sent on
   * every load/save so the API route resolves the 3D definition even when
   * the lesson also carries a 2D stage simulation.
   */
  simulationId?: string;
  /** Renders the named-part scene (GLB viewer, procedural scene, …). */
  renderScene: (scene: Hvac3dSceneRenderProps) => ReactNode;
  /** Optional observer for guide layers; purely presentational. */
  onStateChange?: (state: Hvac3dPlayerState) => void;
};

type SaveError = { message: string; conflict: boolean; retryable: boolean };
type Action = Hvac3dTaskRequest['action'];

const endpoint = '/api/learner/hvac-simulations';
const buttonClass =
  'min-h-11 rounded-lg px-4 py-3 text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTaskResponse(value: unknown, lessonId: string): value is Hvac3dTaskResponse {
  if (
    !isRecord(value) ||
    value.success !== true ||
    !isRecord(value.simulation) ||
    !isRecord(value.progress)
  )
    return false;
  const { simulation, progress } = value;
  const string = (item: unknown): item is string => typeof item === 'string';
  const numeric = (item: unknown): item is number =>
    typeof item === 'number' && Number.isFinite(item);
  const stringMap = (item: unknown): boolean =>
    isRecord(item) && Object.values(item).every((entry) => string(entry) || numeric(entry));
  return (
    simulation.lessonId === lessonId &&
    string(simulation.id) &&
    string(simulation.version) &&
    string(simulation.title) &&
    string(simulation.objective) &&
    string(simulation.scenario) &&
    numeric(simulation.chapter) &&
    numeric(simulation.taskNumber) &&
    numeric(simulation.taskCount) &&
    isRecord(simulation.scene) &&
    string(simulation.scene.id) &&
    Array.isArray(simulation.scene.parts) &&
    simulation.scene.parts.every(
      (part) => isRecord(part) && string(part.id) && string(part.label),
    ) &&
    (simulation.task === null ||
      (isRecord(simulation.task) &&
        string(simulation.task.id) &&
        string(simulation.task.kind) &&
        string(simulation.task.title) &&
        string(simulation.task.prompt))) &&
    stringMap(simulation.partStates) &&
    isRecord(simulation.attachments) &&
    Array.isArray(simulation.identifiedPartIds) &&
    Array.isArray(simulation.readings) &&
    typeof simulation.finished === 'boolean' &&
    typeof simulation.passed === 'boolean' &&
    (simulation.score === null || numeric(simulation.score)) &&
    (simulation.feedback === null ||
      (isRecord(simulation.feedback) &&
        string(simulation.feedback.message) &&
        ['info', 'success', 'retry', 'safety'].includes(String(simulation.feedback.kind)))) &&
    Array.isArray(simulation.sources) &&
    Number.isInteger(progress.revision) &&
    Number(progress.revision) >= 0 &&
    Number.isInteger(progress.attemptCount) &&
    typeof progress.mastered === 'boolean' &&
    (progress.bestScore === null || numeric(progress.bestScore)) &&
    (progress.lastSavedAt === null || string(progress.lastSavedAt))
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

/**
 * Tier-2 interaction layer. It owns the save/replay transport against the
 * shared HVAC simulations endpoint (same revision + request-id machinery as
 * HvacCourseSimulation) and the task UI for the four Tier-2 task kinds; the
 * 3D scene itself is injected through renderScene, so any renderer that
 * exposes named parts — the GLB condenser viewer, the procedural equipment
 * scene, or the built-in part-list fallback — can be dropped in without
 * touching scoring or persistence.
 */
export function Hvac3dTaskPlayer({ courseId, lessonId, simulationId, renderScene, onStateChange }: Props) {
  const [data, setData] = useState<Hvac3dTaskResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<SaveError | null>(null);
  const [saveMessage, setSaveMessage] = useState('');
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);
  const [readingInput, setReadingInput] = useState('');
  const pending = useRef<Hvac3dTaskRequest | null>(null);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const currentTask = useRef<string | null>(null);
  const taskHeading = useRef<HTMLHeadingElement | null>(null);

  const load = useCallback(async () => {
    controller.current?.abort();
    const active = new AbortController();
    controller.current = active;
    const token = ++generation.current;
    pending.current = null;
    currentTask.current = null;
    setLoading(true);
    setSaving(false);
    setError(null);
    setSaveMessage('');
    setData(null);
    setSelectedPartId(null);
    setReadingInput('');
    try {
      const params = new URLSearchParams({ courseId, lessonId });
      if (simulationId) params.set('simulationId', simulationId);
      const response = await fetch(`${endpoint}?${params}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: active.signal,
      });
      const payload: unknown = await response.json();
      if (token !== generation.current || active.signal.aborted) return;
      if (!response.ok || !isTaskResponse(payload, lessonId)) {
        throw new Error(
          isRecord(payload) && typeof payload.error === 'string'
            ? payload.error
            : 'The hands-on exercise could not load. Try again.',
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
          caught instanceof Error ? caught.message : 'The hands-on exercise could not load.',
        conflict: false,
        retryable: true,
      });
    } finally {
      if (token === generation.current && !active.signal.aborted) setLoading(false);
    }
  }, [courseId, lessonId, simulationId]);

  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
      controller.current?.abort();
      pending.current = null;
    };
  }, [load]);

  // Observational only: lets a surrounding guide layer sync its
  // demonstration/narration to the current task. Never writes state.
  useEffect(() => {
    if (!data || !onStateChange) return;
    const { simulation } = data;
    onStateChange({
      title: simulation.title,
      task: simulation.task,
      taskNumber: simulation.taskNumber,
      taskCount: simulation.taskCount,
      finished: simulation.finished,
      passed: simulation.passed,
      feedback: simulation.feedback,
      sceneParts: simulation.scene.parts,
    });
  }, [data, onStateChange]);

  // Reset task-local controls before the new task is announced or accepts
  // input; a passive reset can erase a pin selection made after the commit.
  useLayoutEffect(() => {
    const next = data?.simulation.task?.id ?? null;
    if (currentTask.current && next && next !== currentTask.current) {
      taskHeading.current?.focus();
    }
    currentTask.current = next;
  }, [data?.simulation.task?.id]);

  const send = async (request: Hvac3dTaskRequest) => {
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
      if (!isTaskResponse(payload, lessonId))
        throw new Error(
          'The server returned an incomplete result. Reload saved progress or retry this save.',
        );
      pending.current = null;
      // Clear task-specific controls in the same render as the confirmed next task.
      // A passive effect can otherwise erase a learner's first selection after transition.
      if (data?.simulation.task?.id !== payload.simulation.task?.id) {
        setSelectedPartId(null);
        setReadingInput('');
      }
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
    const request: Hvac3dTaskRequest = {
      courseId,
      lessonId,
      simulationId: simulationId ?? data.simulation.id,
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
        className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-base"
        aria-label="HVAC hands-on 3D exercise"
        aria-busy="true"
      >
        <p role="status">Loading your hands-on equipment practice…</p>
      </section>
    );
  if (!data)
    return (
      <section
        className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-base"
        aria-label="HVAC hands-on 3D exercise"
      >
        <p role="alert">{error?.message ?? 'The hands-on exercise is unavailable.'}</p>
        <button
          type="button"
          className={`${buttonClass} mt-4 bg-slate-900 text-white`}
          onClick={() => void load()}
        >
          Retry loading exercise
        </button>
      </section>
    );

  const { simulation, progress } = data;
  const disabled = saving || pending.current !== null;
  const task = simulation.task;
  const tasksCompleted = simulation.finished
    ? simulation.taskCount
    : Math.max(0, simulation.taskNumber - 1);

  // Scene interactions route through the current task: a part tap answers
  // an identify task outright; for tool/state tasks it selects the part the
  // follow-up controls act on.
  const handlePartInteract = (partId: string) => {
    if (!task || disabled || simulation.finished) return;
    if (task.kind === 'identify-part') {
      apply({ type: 'interact-part', taskId: task.id, partId });
    } else {
      setSelectedPartId(partId);
    }
  };

  const sceneProps: Hvac3dSceneRenderProps = {
    parts: simulation.scene.parts,
    partStates: simulation.partStates,
    attachments: simulation.attachments,
    identifiedPartIds: simulation.identifiedPartIds,
    selectedPartId,
    activeTask: task,
    disabled: disabled || simulation.finished,
    onPartInteract: handlePartInteract,
    onSelectPart: setSelectedPartId,
  };

  return (
    <section
      className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 text-base text-slate-900"
      aria-label="HVAC hands-on 3D exercise"
      aria-busy={saving}
    >
      <header className="border-b border-slate-200 bg-white p-5 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <span className="rounded-full bg-orange-100 px-3 py-1 text-sm font-semibold text-orange-950">
            Hands-on 3D practice
          </span>
          <span className="text-sm text-slate-600">Chapter {simulation.chapter} practice</span>
        </div>
        <h2 className="text-2xl font-bold">{simulation.title}</h2>
        <p className="mt-2 text-base leading-relaxed text-slate-700">{simulation.objective}</p>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          Synthetic equipment and readings. Hands-on mastery records learning practice; it does
          not award physical training hours or an official certification.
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
            {renderScene(sceneProps)}
            <div
              className="mt-4 grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]"
              role="group"
              aria-label="Equipment parts"
            >
              {simulation.scene.parts.map((part) => {
                const identified = simulation.identifiedPartIds.includes(part.id);
                return (
                  <button
                    key={part.id}
                    type="button"
                    disabled={disabled || simulation.finished}
                    aria-pressed={selectedPartId === part.id}
                    onClick={() => handlePartInteract(part.id)}
                    className={`flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${
                      identified
                        ? 'bg-emerald-50 text-emerald-900'
                        : selectedPartId === part.id
                          ? 'bg-orange-50 text-slate-900 ring-2 ring-orange-500'
                          : 'bg-white text-slate-700 ring-1 ring-slate-200'
                    }`}
                  >
                    <span aria-hidden="true">{identified ? '✓' : '•'}</span>
                    {part.label}
                  </button>
                );
              })}
            </div>
            {simulation.readings.length > 0 && (
              <dl
                className="mt-5 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2"
                aria-label="Scene model readings"
                aria-live="polite"
                aria-atomic="true"
              >
                {simulation.readings.map((reading) => (
                  <div
                    key={reading.id}
                    className="min-w-0 rounded-lg border border-slate-500 bg-slate-900 p-4 text-white"
                    data-reading-id={reading.id}
                  >
                    <dt className="text-base text-slate-100">{reading.label}</dt>
                    <dd className="my-1 break-words text-2xl font-semibold tabular-nums">
                      {reading.value}
                      {reading.unit && <span className="ml-2 text-base">{reading.unit}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>

          <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <h3 className="text-lg font-bold">Your service scenario</h3>
            <p className="mt-3 whitespace-pre-line text-base leading-relaxed text-slate-700">
              {simulation.scenario}
            </p>
            <label
              className="mt-6 block text-base font-semibold"
              htmlFor={`hvac-3d-progress-${lessonId}`}
            >
              {simulation.finished
                ? 'Hands-on tasks complete'
                : `Task ${simulation.taskNumber} of ${simulation.taskCount}`}
            </label>
            <progress
              id={`hvac-3d-progress-${lessonId}`}
              className="mt-2 h-3 w-full accent-orange-600"
              max={Math.max(1, simulation.taskCount)}
              value={tasksCompleted}
            >
              {tasksCompleted} of {simulation.taskCount}
            </progress>

            {simulation.feedback && (
              <div
                role="status"
                aria-live="polite"
                className={`mt-5 rounded-lg border p-4 text-base leading-relaxed ${simulation.feedback.kind === 'success' ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : simulation.feedback.kind === 'safety' ? 'border-red-300 bg-red-50 text-red-950' : 'border-sky-300 bg-sky-50 text-sky-950'}`}
              >
                <strong className="mb-1 block">
                  {simulation.feedback.kind === 'safety'
                    ? 'Safety stop'
                    : simulation.feedback.kind === 'retry'
                      ? 'Review and try again'
                      : simulation.feedback.kind === 'success'
                        ? 'Practice feedback'
                        : 'Model feedback'}
                </strong>
                {simulation.feedback.message}
              </div>
            )}

            {task && !simulation.finished && (
              <div className="mt-6">
                <h4
                  ref={taskHeading}
                  tabIndex={-1}
                  className="text-lg font-bold focus:outline-none"
                >
                  {task.title}
                </h4>
                <p className="mt-3 text-base leading-relaxed">{task.prompt}</p>

                {task.kind === 'identify-part' && (
                  <p className="mt-3 text-sm text-slate-600">
                    Select the part in the scene, or use the part list beside it.
                  </p>
                )}

                {task.kind === 'attach-tool' && (
                  <div className="mt-5 space-y-3">
                    <p className="text-base text-slate-700">
                      {selectedPartId
                        ? `Selected part: ${simulation.scene.parts.find((part) => part.id === selectedPartId)?.label ?? selectedPartId}`
                        : 'First select the part in the scene, then choose the tool to attach.'}
                    </p>
                    <div role="group" aria-label="Choose the tool to attach" className="space-y-3">
                      {(task.toolOptions ?? []).map((tool) => (
                        <button
                          key={tool.id}
                          type="button"
                          disabled={disabled || !selectedPartId}
                          className={`${buttonClass} w-full border border-slate-300 bg-slate-50 text-left text-slate-900 hover:border-orange-500 hover:bg-orange-50`}
                          onClick={() => {
                            if (selectedPartId)
                              apply({
                                type: 'attach-tool',
                                taskId: task.id,
                                toolId: tool.id,
                                partId: selectedPartId,
                              });
                          }}
                        >
                          Attach {tool.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {task.kind === 'set-part-state' && (
                  <div className="mt-5 space-y-3">
                    <p className="text-base text-slate-700">
                      {selectedPartId
                        ? `Selected part: ${simulation.scene.parts.find((part) => part.id === selectedPartId)?.label ?? selectedPartId}`
                        : 'First select the part in the scene, then choose its state.'}
                    </p>
                    <div role="group" aria-label="Choose the part state" className="space-y-3">
                      {(task.stateOptions ?? []).map((option) => (
                        <button
                          key={String(option.value)}
                          type="button"
                          disabled={disabled || !selectedPartId}
                          className={`${buttonClass} w-full border border-slate-300 bg-slate-50 text-left text-slate-900 hover:border-orange-500 hover:bg-orange-50`}
                          onClick={() => {
                            if (selectedPartId)
                              apply({
                                type: 'set-part-state',
                                taskId: task.id,
                                partId: selectedPartId,
                                value: option.value,
                              });
                          }}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {task.kind === 'read-value' && (
                  <form
                    className="mt-5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const value = Number(readingInput);
                      if (readingInput.trim() === '' || !Number.isFinite(value)) return;
                      apply({ type: 'submit-reading', taskId: task.id, value });
                    }}
                  >
                    <label htmlFor={`hvac-3d-reading-${lessonId}`} className="block text-base font-semibold">
                      {task.readingLabel ?? 'Reading'}
                      {task.readingUnit ? ` (${task.readingUnit})` : ''}
                    </label>
                    <input
                      id={`hvac-3d-reading-${lessonId}`}
                      type="number"
                      step="any"
                      value={readingInput}
                      disabled={disabled}
                      onChange={(event) => setReadingInput(event.target.value)}
                      className="mt-2 min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 py-2 text-base focus-visible:ring-2 focus-visible:ring-orange-500"
                    />
                    <button
                      type="submit"
                      disabled={disabled || readingInput.trim() === ''}
                      className={`${buttonClass} mt-3 w-full bg-orange-700 text-white hover:bg-orange-800`}
                    >
                      Report reading
                    </button>
                  </form>
                )}
              </div>
            )}

            {simulation.finished && (
              <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-5">
                <h4 className="text-xl font-bold">
                  {simulation.passed ? 'Hands-on exercise mastered' : 'Attempt complete'}
                </h4>
                {simulation.score !== null && (
                  <p className="mt-2 text-base">
                    This attempt: <strong>{simulation.score}%</strong>
                  </p>
                )}
                <p className="mt-3 text-base leading-relaxed">
                  {simulation.passed
                    ? 'Your practice result is saved. You can repeat the exercise to strengthen your hands-on reasoning.'
                    : 'Review the feedback, then practice the exercise again. Your best saved result is retained.'}
                </p>
              </div>
            )}

            <button
              type="button"
              disabled={disabled || simulation.feedback === null}
              onClick={() => apply({ type: 'reset' })}
              className={`${buttonClass} mt-6 w-full border border-slate-300 bg-white text-slate-800`}
            >
              {simulation.finished ? 'Practice again' : 'Restart this practice'}
            </button>
            <p className="mt-2 text-sm text-slate-600">
              Restarting preserves your best saved score and mastery.
            </p>
          </div>
        </div>

        {simulation.sources.length > 0 && (
          <details className="mt-6 rounded-lg border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer text-base font-semibold focus-visible:ring-2 focus-visible:ring-orange-500">
              Reference material
            </summary>
            <ul className="mt-3 space-y-2">
              {simulation.sources.map((source) => (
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

export default Hvac3dTaskPlayer;
