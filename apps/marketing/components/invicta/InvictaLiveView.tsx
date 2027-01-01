'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import type { VoiceProgressSnapshot } from '@/lib/invicta/voice-narration';

/**
 * Invicta live view (Dec 24, 2026) — watch a job work, Replit-style.
 *
 * Polls /api/apps/invicta/jobs/[runId]/live (the platform's polling
 * pattern for run updates, cursor-based on the run's event ledger)
 * and renders what the run records as it records it:
 *   - for studio jobs, the dual pane (Jan 1, 2027 — the owner's
 *     layout): the job's page rendering live on the LEFT as the
 *     build writes it, and on the RIGHT the step timeline with
 *     live status, per-step work (files created/changed, with the
 *     focus step's content open as a code stream), output, notes,
 *     and the checker verdict,
 *   - the event ledger streaming in,
 *   - for browser jobs, the frames the agent's session recorded,
 *     and a browser panel showing the page the agent is on and
 *     its narrated turns with the exact actions taken.
 *
 * Browser honesty: customer browser jobs do not produce a video
 * stream — the platform's browser runtime records each completed
 * step (page, summary, actions) as a checkpoint, and this view shows
 * those checkpoints live as they land. The panel says so.
 */

export type WorkFile = { path: string; content: string | null; contentTruncated: boolean };

export type StepWork = {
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

export type LiveStep = {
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

export type LiveEvent = {
  id: number;
  step_id: string | null;
  event_type: string;
  level: string;
  message: string;
  created_at: string;
};

export type BrowserTurn = {
  turn: number;
  summary: string;
  url: string;
  actions: Array<{ type: string; ref: string | null }>;
  actionCount: number | null;
  durationMs: number | null;
};

export type BrowserNarration = {
  taskId: string;
  taskStatus: string;
  phase: string;
  reason: string | null;
  currentUrl: string | null;
  output: string | null;
  turns: BrowserTurn[];
};

export type LiveFeed = {
  run: { id: string; status: string; preview_url: string | null };
  kind: 'studio' | 'browser';
  terminal: boolean;
  cursor: number;
  steps: LiveStep[];
  events: LiveEvent[];
  /**
   * The job's built page (Jan 1, 2027): 'building' once the lane
   * has written the job's files and they are still being checked,
   * 'staged' once the delivery is staged, 'none' before any files
   * exist and for jobs that deliver no page. Mirrors the server
   * feed's preview block in lib/invicta/live-feed.ts.
   */
  preview: { state: 'none' | 'building' | 'staged'; url: string | null };
  browser: BrowserNarration | null;
  browserLogs: Array<{ level: string; message: string; created_at: string }>;
  /**
   * Browser jobs only: frames recorded from the job's own browser
   * session (signed URLs minted server-side for the run's owner) —
   * the server feed has emitted these since Dec 24, 2026; this
   * view renders them from Jan 1, 2027.
   */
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

function StepWorkBlock({ work, openFiles = false }: { work: StepWork; openFiles?: boolean }) {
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
                {file.content !== null &&
                  (openFiles ? (
                    <>
                      {file.contentTruncated && (
                        <p className="mt-1 text-xs text-neutral-500">
                          File content shown truncated, exactly as the run record carries it.
                        </p>
                      )}
                      <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-neutral-900 p-3 font-mono text-xs leading-relaxed text-neutral-100">
                        {file.content}
                      </pre>
                    </>
                  ) : (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs font-medium text-neutral-700 underline">
                        View file content{file.contentTruncated ? ' (truncated)' : ''}
                      </summary>
                      <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-neutral-900 p-3 font-mono text-xs leading-relaxed text-neutral-100">
                        {file.content}
                      </pre>
                    </details>
                  ))}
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

/**
 * The LEFT pane of the studio dual-pane view (Jan 1, 2027 — the
 * owner's layout: the visual effect on the left): the job's page
 * itself, served by the preview route from the job's own written
 * files. While the lane state is 'building' the files are final
 * bytes still being checked, and the label says so; at 'staged'
 * the label flips to the finished page. Before any files exist
 * the pane says plainly what it is waiting for — it never renders
 * a placeholder page. Jobs that deliver no page (codebase work)
 * and jobs that ended early get a plain statement, not a fake
 * render. The iframe reloads when the feed's file set changes
 * (the parent keys it by that signature): a new step settle or a
 * lane-state change is what lands new files.
 */
function PreviewPane({
  preview,
  terminal,
  runStatus,
  hasFiles,
  frameKey,
}: {
  preview: LiveFeed['preview'];
  terminal: boolean;
  runStatus: string;
  hasFiles: boolean;
  frameKey: string;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-300">
      <div className="border-b border-neutral-200 bg-neutral-100 px-3 py-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
          {preview.state === 'staged'
            ? 'Your finished page'
            : preview.state === 'building'
              ? 'Live preview — your page as the job builds it; still being checked'
              : 'Preview'}
        </p>
      </div>
      {preview.state !== 'none' && preview.url ? (
        <iframe
          key={frameKey}
          src={preview.url}
          title={
            preview.state === 'staged'
              ? 'Your finished page, built by this job'
              : 'Live preview of the page this job is building'
          }
          sandbox="allow-scripts allow-modals allow-forms"
          className="h-96 w-full bg-white"
        />
      ) : (
        <div className="px-3 py-3">
          {!terminal ? (
            <p className="text-sm text-neutral-600">
              The build has not written its first files yet — this pane shows the page the moment
              they land.
            </p>
          ) : runStatus === 'failed' || runStatus === 'canceled' ? (
            <p className="text-sm text-neutral-600">
              This job ended before a finished page was delivered — the build record on the right
              shows where it stopped.
            </p>
          ) : hasFiles ? (
            <p className="text-sm text-neutral-600">
              This job's work is the files in the build record on the right; it did not deliver a
              viewable page.
            </p>
          ) : (
            <p className="text-sm text-neutral-600">
              This job works in the codebase, not on a page — the build record is on the right.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Browser jobs' live visual (Jan 1, 2027): the frames the job's
 * own browser session recorded and persisted into the run's
 * library, already signed and returned by the server feed. The
 * latest frame is the main visual; the filmstrip beneath selects
 * any recorded frame. The label says what these are — recorded
 * frames from the job's session, not a live video feed.
 */
function BrowserFrames({ frames }: { frames: LiveFeed['browserFrames'] }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (frames.length === 0) return null;
  const selected = frames.find((frame) => frame.id === selectedId) ?? frames[frames.length - 1];
  return (
    <div className="overflow-hidden rounded-xl border border-neutral-300">
      <div className="border-b border-neutral-200 bg-neutral-100 px-3 py-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-600">
          Recorded frames from this job's browser session
        </p>
        <p className="mt-0.5 text-xs text-neutral-500">
          Each frame is a screenshot the agent saved as it worked — the newest is shown; pick any
          frame below to see that moment. This is a recording of the session, not a live video
          feed.
        </p>
      </div>
      <div className="bg-neutral-900 px-3 py-3">
        <img
          src={selected.url}
          alt={`Browser frame recorded at ${formatTime(selected.capturedAt)}`}
          className="mx-auto max-h-96 w-auto max-w-full rounded-lg"
        />
        <p className="mt-2 text-center font-mono text-xs text-neutral-400">
          {formatTime(selected.capturedAt)}
        </p>
      </div>
      {frames.length > 1 && (
        <div className="flex gap-2 overflow-x-auto px-3 py-2">
          {frames.map((frame) => (
            <button
              key={frame.id}
              type="button"
              onClick={() => setSelectedId(frame.id)}
              aria-pressed={frame.id === selected.id}
              className={`shrink-0 overflow-hidden rounded-md border-2 ${
                frame.id === selected.id ? 'border-emerald-600' : 'border-transparent opacity-70'
              }`}
            >
              <img
                src={frame.url}
                alt={`Frame recorded at ${formatTime(frame.capturedAt)}`}
                className="h-14 w-auto"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function BrowserPanel({
  browser,
  logs,
  goal,
}: {
  browser: BrowserNarration | null;
  logs: LiveFeed['browserLogs'];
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
          You are watching the agent's recorded steps: each step appears here as the agent completes
          and checkpoints it — the page it is on, what it did, and the exact actions taken. Customer
          browser jobs do not send a live video feed; this action record is the live view.
        </p>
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
  feedFetcher,
  onProgress,
}: {
  runId: string;
  kind?: 'studio' | 'browser';
  runStatus: string;
  goal: string;
  /**
   * Optional alternate feed source. Defaults to polling the live
   * job feed API. A supplied fetcher must be stable across renders
   * (it is read through a ref) and return the same LiveFeed shape —
   * used by the product page's recorded-run replay, which drives
   * this exact view from a recorded run instead of a live job.
   */
  feedFetcher?: (after: number) => Promise<LiveFeed>;
  /**
   * Optional progress observer, called after every successful poll
   * with the run's current step/status snapshot — the same records
   * this view renders. The Studio's voice controls use it to narrate
   * milestones from this existing stream (no parallel feed). Read
   * through a ref, so an unstable callback is safe.
   */
  onProgress?: (snapshot: VoiceProgressSnapshot) => void;
}) {
  const [feed, setFeed] = useState<LiveFeed | null>(null);
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [status, setStatus] = useState(runStatus);
  const [terminal, setTerminal] = useState(TERMINAL_RUN_STATUSES.has(runStatus));
  const [feedError, setFeedError] = useState(false);
  const cursorRef = useRef(0);
  const feedFetcherRef = useRef(feedFetcher);
  feedFetcherRef.current = feedFetcher;
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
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
        let data: LiveFeed;
        if (feedFetcherRef.current) {
          data = await feedFetcherRef.current(cursorRef.current);
        } else {
          const res = await fetch(
            `/api/apps/invicta/jobs/${runId}/live?after=${cursorRef.current}`,
            { cache: 'no-store' },
          );
          if (!res.ok) throw new Error('live');
          data = (await res.json()) as LiveFeed;
        }
        if (cancelled) return;
        cursorRef.current = data.cursor;
        setFeed(data);
        setStatus(data.run.status);
        setTerminal(data.terminal);
        setFeedError(false);
        onProgressRef.current?.({
          runId,
          status: data.run.status,
          terminal: data.terminal,
          previewUrl: data.run.preview_url,
          steps: data.steps.map((step) => ({
            id: step.id,
            ordinal: step.ordinal,
            name: step.name,
            status: step.status,
          })),
        });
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
  // The build column's focus step (Jan 1, 2027): the step whose
  // files render OPEN as the code stream — the one working now,
  // else the newest step that produced files. It derives from the
  // feed on every poll, so the stream auto-follows the newest
  // settled work without any client-side bookkeeping.
  const stepsWithFiles = steps.filter((step) => step.work.files.length > 0);
  const focusStep =
    stepsWithFiles.find((step) => step.status === 'running' || step.status === 'verifying') ??
    stepsWithFiles[stepsWithFiles.length - 1] ??
    null;
  const hasFiles = stepsWithFiles.length > 0;
  // The preview iframe reloads exactly when this signature moves:
  // a lane-state change (building → staged) or a step settle that
  // changed the file set — the moments new files actually land.
  const frameSignature = [
    feed?.preview.state ?? 'none',
    ...steps.map(
      (step) => `${step.id}:${step.status}:${step.work.files.map((file) => file.path).join(',')}`,
    ),
  ].join('|');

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
        <div className="mt-3 space-y-3">
          <BrowserFrames frames={feed?.browserFrames ?? []} />
          <BrowserPanel browser={feed?.browser ?? null} logs={feed?.browserLogs ?? []} goal={goal} />
        </div>
      )}

      {effectiveKind === 'studio' ? (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <PreviewPane
            preview={feed?.preview ?? { state: 'none', url: null }}
            terminal={terminal}
            runStatus={status}
            hasFiles={hasFiles}
            frameKey={frameSignature}
          />
          <div className="min-w-0">
            <BuildColumn
              steps={steps}
              activeStep={activeStep}
              events={events}
              terminal={terminal}
              focusStepId={focusStep?.id ?? null}
              ledgerRef={ledgerRef}
            />
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <BuildColumn
            steps={steps}
            activeStep={activeStep}
            events={events}
            terminal={terminal}
            focusStepId={focusStep?.id ?? null}
            ledgerRef={ledgerRef}
          />
        </div>
      )}
    </div>
  );
}

function BuildColumn({
  steps,
  activeStep,
  events,
  terminal,
  focusStepId,
  ledgerRef,
}: {
  steps: LiveStep[];
  activeStep: LiveStep | undefined;
  events: LiveEvent[];
  terminal: boolean;
  focusStepId: string | null;
  ledgerRef: RefObject<HTMLOListElement | null>;
}) {
  return (
    <>
      <div>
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
                  <StepWorkBlock work={step.work} openFiles={step.id === focusStepId} />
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
    </>
  );
}
