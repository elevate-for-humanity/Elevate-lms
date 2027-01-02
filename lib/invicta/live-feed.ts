import { INVICTA_CUSTOMER_RUN_FILTER } from './customer-run-scope';
import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractStepWorkEvidence,
  shapeBrowserNarration,
  type BrowserNarration,
  type StepWorkEvidence,
} from '@/lib/devstudio/studio-work-evidence';

/**
 * Invicta live feed — the data behind the standalone app's live view
 * (Dec 24, 2026).
 *
 * The customer watches a job work the way Replit shows work: the run's
 * steps as they start and settle, the files and output each step
 * produced, and — for browser jobs — the agent's narrated browser
 * turns with the exact actions it took. Everything here is read from
 * the platform's real run records (studio_runs / studio_run_steps /
 * studio_run_events / studio_run_artifacts, plus the bound
 * browser.execute ai_task's persisted checkpoints). Nothing is
 * synthesized for display.
 *
 * Delivery follows the platform's existing pattern for run updates —
 * the studio app already polls the jobs list; this feed is the
 * per-run, cursor-based version of that poll: pass `afterEventId`
 * from the previous response's `cursor` and only newer ledger events
 * come back. Steps and browser narration are returned whole each
 * time (they are small, bounded records).
 *
 * Ownership: the run lookup is scoped by BOTH the run id and the
 * caller's user id, exactly like the job detail route — another
 * customer's run returns null here and 404 at the route.
 */

export const INVICTA_TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'canceled']);

const MAX_EVENTS_PER_POLL = 300;
const MAX_BROWSER_LOG_LINES = 100;

export type InvictaLiveStep = {
  id: string;
  ordinal: number;
  name: string;
  specialist: string | null;
  tool_name: string | null;
  status: string;
  required: boolean;
  attempts: number;
  max_attempts: number;
  started_at: string | null;
  completed_at: string | null;
  /** What the step actually did, shaped from its recorded output. */
  work: StepWorkEvidence;
};

export type InvictaLiveEvent = {
  id: number;
  step_id: string | null;
  event_type: string;
  level: string;
  message: string;
  payload: Record<string, unknown> | null;
  created_at: string;
};

export type InvictaLiveFeed = {
  run: {
    id: string;
    goal: string;
    status: string;
    preview_url: string | null;
    active_step_id: string | null;
    started_at: string | null;
    completed_at: string | null;
    created_at: string;
    updated_at: string;
  };
  kind: 'studio' | 'browser';
  terminal: boolean;
  /** Pass back as `afterEventId` on the next poll. */
  cursor: number;
  steps: InvictaLiveStep[];
  events: InvictaLiveEvent[];
  artifacts: Array<{
    id: string;
    step_id: string | null;
    artifact_type: string;
    name: string;
    uri: string | null;
    status: string;
    created_at: string;
  }>;
  /**
   * The job's built page, for the Studio's live build view (Jan 1,
   * 2027): computed server-side from the lane ledgers (the platform
   * / general job rows) — 'building' once the lane records
   * 'planned' (the job's exact files are written and the preview
   * route serves them, still being checked), 'staged' once the
   * delivery is staged, 'none' before any files exist and for jobs
   * that deliver no page (browser and codebase jobs). `url` is the
   * run's own preview route whenever a page can be served.
   */
  preview: { state: 'none' | 'building' | 'staged'; url: string | null };
  /** Browser jobs only: the bound browser task's narrated turns. */
  browser: BrowserNarration | null;
  /** Browser jobs only: the browser task's own log lines, oldest first. */
  browserLogs: Array<{ level: string; message: string; created_at: string }>;
  /**
   * Browser jobs only: frames recorded from this job's own browser
   * session and persisted into the run's library ('browser_frame'
   * artifacts). `url` is a short-lived signed URL minted server-side
   * for the run's owner — this feed is owner-scoped end to end, so
   * another customer never receives another customer's frames.
   */
  browserFrames: Array<{ id: string; capturedAt: string; url: string }>;
};

export async function getInvictaLiveFeed(
  db: SupabaseClient,
  userId: string,
  runId: string,
  afterEventId = 0,
): Promise<InvictaLiveFeed | null> {
  const { data: run, error } = await db
    .from('studio_runs')
    .select(
      'id, goal, status, preview_url, active_step_id, started_at, completed_at, created_at, updated_at, context',
    )
    .eq('id', runId)
    .eq('user_id', userId)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .maybeSingle();
  if (error) throw error;
  if (!run) return null;

  const [{ data: steps }, { data: events }, { data: artifacts }, { data: submitted }] =
    await Promise.all([
      db
        .from('studio_run_steps')
        .select(
          'id, ordinal, name, specialist, tool_name, status, required, output, error, attempts, max_attempts, started_at, completed_at',
        )
        .eq('run_id', run.id)
        .order('ordinal', { ascending: true }),
      db
        .from('studio_run_events')
        .select('id, step_id, event_type, level, message, payload, created_at')
        .eq('run_id', run.id)
        .gt('id', Math.max(0, Math.floor(afterEventId) || 0))
        .order('id', { ascending: true })
        .limit(MAX_EVENTS_PER_POLL),
      db
        .from('studio_run_artifacts')
        .select('id, step_id, artifact_type, name, uri, status, created_at, metadata')
        .eq('run_id', run.id)
        .order('created_at', { ascending: true }),
      // Job kind lives on the run's submission event (see the jobs
      // route); it is fetched outside the cursor window so the kind
      // is stable across polls.
      db
        .from('studio_run_events')
        .select('payload')
        .eq('run_id', run.id)
        .eq('event_type', 'invicta.job.submitted')
        .order('id', { ascending: true })
        .limit(1),
    ]);

  const kind =
    (submitted?.[0]?.payload as Record<string, unknown> | undefined)?.job_kind === 'browser'
      ? 'browser'
      : 'studio';

  // The preview block (Jan 1, 2027): the lane ledger's state for
  // this run, read owner-scoped exactly like the run itself. Only
  // the two page-building lanes (platform / general) have a
  // servable page; every other customer run kind reports 'none'.
  // Best-effort like the browser reads below: a lane read failure
  // yields 'none', never a broken feed.
  let preview: InvictaLiveFeed['preview'] = { state: 'none', url: null };
  const executionKind = (run.context as Record<string, unknown> | null)?.invicta_execution_kind;
  if (executionKind === 'platform_job' || executionKind === 'general_job') {
    try {
      const { data: laneJob } = await db
        .from(executionKind === 'platform_job' ? 'invicta_platform_jobs' : 'invicta_general_jobs')
        .select('state')
        .eq('run_id', run.id)
        .eq('owner_id', userId)
        .maybeSingle();
      if (laneJob?.state === 'planned') {
        preview = { state: 'building', url: `/api/apps/invicta/jobs/${run.id}/preview` };
      } else if (laneJob?.state === 'staged') {
        preview = {
          state: 'staged',
          url: run.preview_url ?? `/api/apps/invicta/jobs/${run.id}/preview`,
        };
      }
    } catch {
      preview = { state: 'none', url: null };
    }
  }

  const eventRows = (events ?? []) as InvictaLiveEvent[];
  const cursor = eventRows.length > 0 ? eventRows[eventRows.length - 1].id : Math.max(0, Math.floor(afterEventId) || 0);

  let browser: BrowserNarration | null = null;
  let browserLogs: InvictaLiveFeed['browserLogs'] = [];
  let browserFrames: InvictaLiveFeed['browserFrames'] = [];
  if (kind === 'browser') {
    // Recorded frames for this job's browser session, persisted into
    // the run's library by the browser agent (browser_frame
    // artifacts). Signed URLs are minted here, server-side, only for
    // rows on THIS owner's run — the run lookup above is already
    // id + user_id scoped, so another customer's frames can never
    // appear. Best-effort: a signing failure yields no frames, never
    // a broken feed. (Bucket literal matches BROWSER_FRAMES_BUCKET in
    // lib/devstudio/browser-frame-recording.ts.)
    try {
      const frameRows = ((artifacts ?? []) as Array<{
        id: string;
        artifact_type: string;
        uri: string | null;
        created_at: string;
        metadata: unknown;
      }>).filter((row) => row.artifact_type === 'browser_frame' && row.uri);
      if (frameRows.length && db.storage?.from) {
        const { data: signed } = await db.storage
          .from('documents')
          .createSignedUrls(
            frameRows.map((row) => row.uri as string),
            3600,
          );
        const urlByPath = new Map<string, string>();
        for (const entry of (signed ?? []) as Array<{ path?: string; signedUrl?: string }>) {
          if (entry.path && entry.signedUrl) urlByPath.set(entry.path, entry.signedUrl);
        }
        browserFrames = frameRows
          .map((row) => {
            const url = urlByPath.get(row.uri as string);
            if (!url) return null;
            const capturedAt = (row.metadata as { captured_at?: unknown } | null)?.captured_at;
            return {
              id: row.id,
              capturedAt: typeof capturedAt === 'string' ? capturedAt : row.created_at,
              url,
            };
          })
          .filter((frame): frame is NonNullable<typeof frame> => frame !== null)
          .sort((a, b) => (a.capturedAt < b.capturedAt ? -1 : a.capturedAt > b.capturedAt ? 1 : 0));
      }
    } catch {
      browserFrames = [];
    }
    // The browser work itself is a browser.execute ai_task bound to
    // this run and owned by the same customer (the binding the
    // platform's own acquisition checkpoint recovery uses).
    const { data: browserTasks } = await db
      .from('ai_tasks')
      .select('id, status, error_message, result_json, tool_output, created_at, updated_at')
      .eq('studio_run_id', run.id)
      .eq('requested_by', userId)
      .eq('tool_name', 'browser.execute')
      .order('created_at', { ascending: false })
      .limit(1);
    const browserTask = (browserTasks?.[0] ?? null) as Record<string, unknown> | null;
    browser = shapeBrowserNarration(browserTask);
    if (browser) {
      // The browser agent's own log lines ("Browser checkpoint 3
      // persisted (2 actions)") are part of the narration. Best-effort:
      // a log read failure never breaks the feed.
      try {
        const { data: logs } = await db
          .from('ai_task_logs')
          .select('level, message, created_at')
          .eq('task_id', browser.taskId)
          .order('created_at', { ascending: true })
          .limit(MAX_BROWSER_LOG_LINES);
        browserLogs = (logs ?? []) as InvictaLiveFeed['browserLogs'];
      } catch {
        browserLogs = [];
      }
    }
  }

  return {
    run: {
      id: run.id,
      goal: run.goal,
      status: run.status,
      preview_url: run.preview_url,
      active_step_id: run.active_step_id,
      started_at: run.started_at,
      completed_at: run.completed_at,
      created_at: run.created_at,
      updated_at: run.updated_at,
    },
    kind,
    terminal: INVICTA_TERMINAL_RUN_STATUSES.has(run.status),
    cursor,
    steps: (steps ?? []).map((step) => ({
      id: step.id,
      ordinal: step.ordinal,
      name: step.name,
      specialist: step.specialist,
      tool_name: step.tool_name,
      status: step.status,
      required: step.required,
      attempts: step.attempts,
      max_attempts: step.max_attempts,
      started_at: step.started_at,
      completed_at: step.completed_at,
      work: extractStepWorkEvidence(step.output, step.error),
    })),
    events: eventRows,
    artifacts: (artifacts ?? []) as InvictaLiveFeed['artifacts'],
    preview,
    browser,
    browserLogs,
    browserFrames,
  };
}
