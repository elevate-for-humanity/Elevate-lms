'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Invicta live view (Dec 24, 2026) — watch a job work, Replit-style.
 *
 * Polls /api/apps/invicta/jobs/[runId]/live (the platform's polling
 * pattern for run updates, cursor-based on the run's event ledger)
 * and renders what the run records as it records it:
 *   - the step timeline with live status,
 *   - per-step work: files created/changed (with content when the
 *     record carries it), output, notes, and the checker verdict,
 *   - the event ledger streaming in,
 *   - for browser jobs, a browser panel showing the recorded frames
 *     from the job's own browser session (newest frame live, full
 *     replay after), the page the agent is on, and its narrated
 *     turns with the exact actions taken.
 *
 * Browser frames: the browser service records frames from the job's
 * session as it works (services/studio-browser frame recording) and
 * the agent persists them into the run's own library; this view plays
 * them back from the owner's feed. Frames appear at the recording
 * interval (about one per second), not as a continuous video stream.
 */

type WorkFile = { path: string; content: string | null; contentTruncated: boolean };

type StepWork = {
  taskId: string | null;
  tool: string | null;
  evaluationStatus: string | null;
  evaluationReasons: string[];
  summary: string | null;
  files: WorkFile[];
  outputExcerpt: string | null;
  observations: string[];
  errorMessage: string | null;
};

type LiveStep = {
  id: string;
  ordinal: number;
  name: string;
  specialist: string | null;
  tool_name: string | null;
  status: string;
  attempts: number;
  started_at: string | null;
  completed_at: string | null;
  work: StepWork;
};

type LiveEvent = {
  id: number;
  step_id: string | null;
  event_type: string;
  level: string;
  message: string;
  created_at: string;
};

type BrowserTurn = {
  turn: number;
  summary: string;
  url: string;
  actions: Array<{ type: string; ref: string | null }>;
  actionCount: number | null;
  durationMs: number | null;
};

type BrowserNarration = {
  taskId: string;
  taskStatus: string;
  phase: string;
  reason: string | null;
  currentUrl: string | null;
  output: string | null;
  turns: BrowserTurn[];
};

type LiveFeed = {
  run: { id: string; status: string; preview_url: string | null };
  kind: 'studio' | 'browser';
  terminal: boolean;
  cursor: number;
  steps: LiveStep[];
  events: LiveEvent[];
  browser: BrowserNarration | null;
  browserLogs: Array<{ level: string; message: string; created_at: string }>;
  browserFrames: Array<{ id: string; capturedAt: string; url: string }>;
};

const POLL_INTERVAL_MS = 2500;
const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'canceled']);

const ACTION_LABELS: Record<string, string> = {
  navigate: 'Navigate',
  click_ref: 'Click',
  fill_ref: 'Fill in',
  select_ref: 'Select',
  press_ref: 'Press key',
  reload: 'Reload',
  scroll: 'Scroll',
};

function formatTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString();
}

function stepStatusMark(status: string): { mark: string; className: string } {
  switch (status) {
    case 'running':
    case 'verifying':
      return { mark: '●', className: 'text-emerald-600' };
    case 'verified':
      return { mark: '✓', className: 'text-emerald-700' };
    case 'failed':
      return { mark: '✕', className: 'text-red-700' };
    case 'blocked':
      return { mark: '⧗', className: 'text-amber-700' };
    case 'skipped':
      return { mark: '↷', className: 'text-neutral-400' };
    default:
      return { mark: '○', className: 'text-neutral-400' };
  }
}

function hasWork(work: StepWork): boolean {
  return Boolean(
    work.summary ||
      work.files.length > 0 ||
      work.outputExcerpt ||
      work.observations.length > 0 ||
      work.errorMessage ||
      work.evaluationStatus,
  );
}

function StepWorkBlock({ work }: { work: StepWork }) {
  if (!hasWork(work)) return null;
  return (
    <div className="mt-2 space-y-2 border-l-2 border-neutral-200 pl-3">
      {work.summary && <p className="text-sm text-neutral-800">{work.summary}</p>}
      {work.errorMessage && <p className="text-sm text-red-800">{work.errorMessage}</p>}
      {work.files.length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            Files {work.files.length === 1 ? 'changed' : 'changed'} ({work.files.length})
          </p>
          <ul className="mt-1 space-y-1">
            {work.files.map((file) => (
              <li key={file.path} className="text-sm">
                <span className="rounded bg-neutral-900 px-1.5 py-0.5 font-mono text-xs text-white">
                  {file.path}
                </span>
                {file.content !== null && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs font-medium text-neutral-700 underline">
                      View file content{file.contentTruncated ? ' (truncated)' : ''}
                    </summary>
                    <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-neutral-900 p-3 font-mono text-xs leading-relaxed text-neutral-100">
                      {file.content}
                    </pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {work.outputExcerpt && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Output</p>
          <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-neutral-100 p-3 font-mono text-xs leading-relaxed text-neutral-800">
            {work.outputExcerpt}
          </pre>
        </div>
      )}
      {work.observations.length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Notes</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-neutral-600">
            {work.observations.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </div>
      )}
      {work.evaluationStatus && (
        <p className="text-xs text-neutral-600">
          Checker verdict: <span className="font-semibold text-neutral-900">{work.evaluationStatus}</span>
          {work.evaluationReasons.length > 0 ? ` — ${work.evaluationReasons.join(' ')}` : ''}
        </p>
      )}
    </div>
  );
}

function BrowserFrameViewer({
  frames,
  live,
}: {
  frames: LiveFeed['browserFrames'];
  live: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [following, setFollowing] = useState(true);
  const count = frames.length;

  // While the job runs and the viewer is following, always show the
  // newest recorded frame.
  useEffect(() => {
    if (following && count > 0) setIndex(count - 1);
  }, [count, following]);

  // Replay: step through the recorded frames at ~4 fps.
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setIndex((current) => {
        if (current >= count - 1) {
          setPlaying(false);
          return current;
        }
        return current + 1;
      });
    }, 250);
    return () => clearInterval(timer);
  }, [playing, count]);

  if (!count) {
    return (
      <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
        Frames from this job's browser session are being recorded as it works — the first frames
        appear here within seconds, and the full recording stays in this job's library for replay.
      </p>
    );
  }
  const frame = frames[Math.min(index, count - 1)];
  return (
    <figure className="space-y-2">
      <img
        src={frame.url}
        alt="Recorded frame from this job's browser session"
        className="w-full rounded-lg border border-neutral-200 bg-neutral-900 object-contain"
      />
      <figcaption className="flex flex-wrap items-center gap-2 text-xs text-neutral-600">
        <span>
          Recorded frame {Math.min(index, count - 1) + 1} of {count}
          {' · '}
          {new Date(frame.capturedAt).toLocaleTimeString()}
          {live && index >= count - 1 ? ' · latest' : ''}
        </span>
        <span className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (index >= count - 1) setIndex(0);
              setFollowing(false);
              setPlaying((value) => !value);
            }}
            className="rounded-md border border-neutral-300 bg-white px-2 py-1 font-medium text-neutral-800"
          >
            {playing ? 'Pause replay' : 'Replay recording'}
          </button>
          {!following && live && (
            <button
              type="button"
              onClick={() => setFollowing(true)}
              className="rounded-md border border-neutral-300 bg-white px-2 py-1 font-medium text-neutral-800"
            >
              Back to latest frame
            </button>
          )}
        </span>
        <input
          type="range"
          min={0}
          max={count - 1}
          value={Math.min(index, count - 1)}
          onChange={(event) => {
            setPlaying(false);
            setFollowing(false);
            setIndex(Number(event.target.value));
          }}
          aria-label="Scrub the recorded frames"
          className="min-w-32 flex-1"
        />
      </figcaption>
    </figure>
  );
}

function BrowserPanel({
  browser,
  logs,
  frames,
  goal,
}: {
  browser: BrowserNarration | null;
  logs: LiveFeed['browserLogs'];
  frames: LiveFeed['browserFrames'];
  goal: string;
}) {
  const turns = browser?.turns ?? [];
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-300">
      <div className="flex items-center gap-2 border-b border-neutral-200 bg-neutral-100 px-3 py-2">
        <span className="flex gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-red-400" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
        </span>
        <span className="min-w-0 flex-1 truncate rounded-md bg-white px-2 py-1 font-mono text-xs text-neutral-700">
          {browser?.currentUrl ?? 'Waiting for the first page…'}
        </span>
        {browser && !['completed', 'failed'].includes(browser.phase) && (
          <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">
            Live
          </span>
        )}
      </div>
      <div className="space-y-3 px-3 py-3">
        <p className="text-xs text-neutral-500">
          You are watching frames recorded from this job's own browser session as it works — about
          one frame a second, with the newest shown live — plus the agent's recorded steps below:
          the page it is on, what it did, and the exact actions taken. The recording stays in this
          job's library, so you can replay the whole job here after it finishes.
        </p>
        <BrowserFrameViewer
          frames={frames}
          live={Boolean(browser && !['completed', 'failed'].includes(browser.phase))}
        />
        {browser?.phase === 'awaiting_authentication' && (
          <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            The agent paused — a sign-in is required.
            {browser.reason ? ` ${browser.reason}` : ''} The task resumes from its checkpoint once
            the sign-in is completed in the workspace session.
          </p>
        )}
        {browser?.phase === 'awaiting_interaction' && (
          <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            The agent paused — it needs a person.
            {browser.reason ? ` ${browser.reason}` : ''}
          </p>
        )}
        {browser?.phase === 'failed' && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
            The browser task ended with a problem.
            {browser.reason ? ` ${browser.reason}` : ''}
          </p>
        )}
        {turns.length === 0 ? (
          <p className="text-sm text-neutral-600">
            {browser
              ? 'The browser session has not recorded its first step yet. This view fills in as the agent works.'
              : `The browser task for “${goal}” has not started its session yet. This view fills in as the agent works.`}
          </p>
        ) : (
          <ol className="space-y-3">
            {turns.map((turn) => (
              <li key={turn.turn} className="border-l-2 border-indigo-200 pl-3">
                <p className="text-sm text-neutral-900">
                  <span className="font-semibold">Step {turn.turn}.</span> {turn.summary}
                </p>
                {turn.url && (
                  <p className="mt-0.5 truncate font-mono text-xs text-neutral-500">{turn.url}</p>
                )}
                {(turn.actions.length > 0 || turn.actionCount !== null) && (
                  <p className="mt-1 flex flex-wrap gap-1">
                    {turn.actions.length > 0
                      ? turn.actions.map((action, index) => (
                          <span
                            key={index}
                            className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-900"
                          >
                            {ACTION_LABELS[action.type] ?? action.type}
                            {action.ref ? ` · ${action.ref}` : ''}
                          </span>
                        ))
                      : <span className="text-xs text-neutral-500">{turn.actionCount} actions</span>}
                    {turn.durationMs !== null && (
                      <span className="text-xs text-neutral-400">
                        {(turn.durationMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
        {browser?.phase === 'completed' && browser.output && (
          <div className="rounded-lg bg-emerald-50 px-3 py-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-900">Result</p>
            <p className="mt-1 whitespace-pre-wrap text-sm text-emerald-950">{browser.output}</p>
          </div>
        )}
        {logs.length > 0 && (
          <details>
            <summary className="cursor-pointer text-xs font-medium text-neutral-700 underline">
              Agent log ({logs.length})
            </summary>
            <ol className="mt-2 max-h-40 space-y-0.5 overflow-auto font-mono text-xs text-neutral-600">
              {logs.map((line, index) => (
                <li key={index}>
                  <span className="text-neutral-400">{formatTime(line.created_at)}</span> {line.message}
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </div>
  );
}

export function InvictaLiveView({
  runId,
  kind,
  runStatus,
  goal,
}: {
  runId: string;
  kind?: 'studio' | 'browser';
  runStatus: string;
  goal: string;
}) {
  const [feed, setFeed] = useState<LiveFeed | null>(null);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [status, setStatus] = useState(runStatus);
  const [terminal, setTerminal] = useState(TERMINAL_RUN_STATUSES.has(runStatus));
  const [feedError, setFeedError] = useState(false);
  const cursorRef = useRef(0);
  const seenEventsRef = useRef<Set<number>>(new Set());
  const eventsRef = useRef<LiveEvent[]>([]);
  const ledgerRef = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    setFeed(null);
    setEvents([]);
    setStatus(runStatus);
    setTerminal(TERMINAL_RUN_STATUSES.has(runStatus));
    setFeedError(false);
    cursorRef.current = 0;
    seenEventsRef.current = new Set();
    eventsRef.current = [];
    // runStatus is the seed for a newly opened run only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    async function poll() {
      try {
        const res = await fetch(
          `/api/apps/invicta/jobs/${runId}/live?after=${cursorRef.current}`,
          { cache: 'no-store' },
        );
        if (!res.ok) throw new Error('live');
        const data = (await res.json()) as LiveFeed;
        if (cancelled) return;
        cursorRef.current = data.cursor;
        setFeed(data);
        setStatus(data.run.status);
        setTerminal(data.terminal);
        setFeedError(false);
        if (data.events.length > 0) {
          // Accumulate outside any state updater: updaters must stay
          // pure (React may invoke them twice in dev StrictMode, which
          // would eat the batch). The ref mirror is the append log;
          // state is set to its snapshot.
          const fresh = data.events.filter((event) => !seenEventsRef.current.has(event.id));
          if (fresh.length > 0) {
            for (const event of fresh) seenEventsRef.current.add(event.id);
            eventsRef.current = [...eventsRef.current, ...fresh];
            setEvents(eventsRef.current);
          }
        }
        if (data.terminal && timer) {
          clearInterval(timer);
          timer = null;
        }
      } catch {
        if (!cancelled) setFeedError(true);
      }
    }

    void poll();
    if (!terminal) {
      timer = setInterval(() => {
        void poll();
      }, POLL_INTERVAL_MS);
    }
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
    // terminal flips once, when the run settles; the interval above
    // also self-clears on the terminal payload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  useEffect(() => {
    const ledger = ledgerRef.current;
    if (ledger) ledger.scrollTop = ledger.scrollHeight;
  }, [events]);

  const steps = feed?.steps ?? [];
  const effectiveKind = feed?.kind ?? kind ?? 'studio';
  const activeStep = steps.find((step) => step.status === 'running' || step.status === 'verifying');

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
          {!terminal && (
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-600" />
            </span>
          )}
          Live view — watch the work
        </h4>
        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
          {terminal ? `Finished · ${status}` : `Running · ${status}`}
        </span>
      </div>
      <p className="mt-1 text-xs text-neutral-500">
        Steps, files, and output appear here as the job records them — the same ledger the run is
        inspected from, streaming in while the work happens.
      </p>
      {feedError && !feed && (
        <p className="mt-2 text-sm text-amber-800">
          The live view could not refresh just now. It retries automatically; the run ledger below
          still has the full record.
        </p>
      )}

      {effectiveKind === 'browser' && (
        <div className="mt-3">
          <BrowserPanel browser={feed?.browser ?? null} logs={feed?.browserLogs ?? []} frames={feed?.browserFrames ?? []} goal={goal} />
        </div>
      )}

      <div className="mt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Steps{activeStep ? ` — now working: ${activeStep.name}` : ''}
        </p>
        {steps.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-600">No steps recorded yet.</p>
        ) : (
          <ol className="mt-2 space-y-3">
            {steps.map((step) => {
              const mark = stepStatusMark(step.status);
              return (
                <li
                  key={step.id}
                  className={`rounded-lg px-2 py-1 ${step.status === 'running' || step.status === 'verifying' ? 'bg-emerald-50' : ''}`}
                >
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="text-neutral-900">
                      <span className={`mr-1.5 ${mark.className}`} aria-hidden="true">
                        {mark.mark}
                      </span>
                      <span className="font-medium">
                        {step.ordinal + 1}. {step.name}
                      </span>
                      {(step.specialist || step.work.tool) && (
                        <span className="text-neutral-500">
                          {' '}
                          · {step.specialist ?? step.work.tool}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs font-medium uppercase tracking-wide text-neutral-500">
                      {step.status}
                      {step.started_at && step.status === 'running'
                        ? ` · since ${formatTime(step.started_at)}`
                        : ''}
                    </span>
                  </div>
                  <StepWorkBlock work={step.work} />
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div className="mt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
          Live ledger
        </p>
        {events.length === 0 ? (
          <p className="mt-1 text-sm text-neutral-600">
            {terminal ? 'No events were recorded for this run.' : 'Waiting for the first recorded event…'}
          </p>
        ) : (
          <ol
            ref={ledgerRef}
            className="mt-2 max-h-56 space-y-1 overflow-auto rounded-lg bg-neutral-50 px-3 py-2"
            aria-live="polite"
          >
            {events.map((event) => (
              <li key={event.id} className="text-xs text-neutral-700">
                <span className="text-neutral-400">{formatTime(event.created_at)}</span>{' '}
                <span
                  className={`rounded px-1 font-mono ${
                    event.level === 'error'
                      ? 'bg-red-100 text-red-900'
                      : event.level === 'warning'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-neutral-200 text-neutral-700'
                  }`}
                >
                  {event.event_type}
                </span>{' '}
                {event.message}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
