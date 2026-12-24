/**
 * lib/ai/paris/queue-watch.ts
 *
 * Anti-queue watcher (owner regime, Dec 24, 2026 — "nothing gets
 * queued and nothing sits"). Companion to the PARIS feed-health
 * watchdog, wired as a stage of the same 5-minute agent-queue drain.
 *
 * The disease this closes: GitHub run CREATION kept succeeding while
 * jobs sat unassigned in the shared GitHub-hosted pool (Dec 24 audit:
 * 91 queued / 7 pending against 12 in progress; the PARIS tick's
 * monitor job pending with zero steps, never touched by a runner).
 * Critical work now runs on our own JIT self-hosted runners, which the
 * workflow_job webhook creates per job — but a missed webhook or a
 * booted VM that never picks its job up must not become a silent
 * stall. This watcher is the safety net with one remedy family for
 * "queued too long" and "runner asleep":
 *
 *   - QUEUE-WATCH: a run of a critical workflow (PARIS tick + the
 *     production deploy set) sitting in queued/pending longer than
 *     QUEUE_STUCK_AFTER_MS is cancelled and its workflow re-dispatched
 *     on main; for tick runs, the JIT waker is also woken for every
 *     still-queued job so a fresh one-job VM is created for it.
 *   - DEPLOY-WATCH: after any push lands on main, if the live
 *     /api/version SHA still differs from the main tip past
 *     DEPLOY_STALE_AFTER_MS, the deployment-coordination workflow is
 *     re-dispatched so the deploy completes instead of sitting.
 *
 * Every remedy is guarded per incident (a run id / a main SHA) inside
 * the heartbeat, so a drain cycle never double-fires, and each
 * incident raises exactly one idempotent owner notification. The
 * heartbeat lands on PARIS's ai_agents record (metadata.queue_watch):
 * when the watcher ran, what it saw, what it did. A watcher that
 * cannot see GitHub records that fact instead of guessing.
 */

import { logger } from '@/lib/logger';

export const QUEUE_STUCK_AFTER_MS = 10 * 60 * 1000;
export const DEPLOY_STALE_AFTER_MS = 20 * 60 * 1000;
export const QUEUE_REMEDY_GUARD_MS = 20 * 60 * 1000;

/** Workflows whose runs must START, never sit: the PARIS tick plus the
 * production deploy path (names confirmed from .github/workflows). */
export const CRITICAL_WORKFLOWS = [
  'paris-code-repair.yml',
  'deploy-admin.yml',
  'deploy-google-lms-trigger.yml',
  'deploy-google-marketing-trigger.yml',
  'google-unified-deploy.yml',
  'release-approved-google-web.yml',
] as const;

/** Re-dispatch target when the live build lags the main tip: the
 * coordination workflow whose job is verifying automatic deployment. */
export const DEPLOY_COORDINATION_WORKFLOW = 'google-unified-deploy.yml';

export interface QueueRunFact {
  id: number;
  workflow: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
  headSha?: string;
  event?: string;
}

export interface QueueWatchFacts {
  now: Date;
  runs: QueueRunFact[];
  liveSha: string | null;
}

export interface QueueIncident {
  kind: 'queue_stuck' | 'deploy_stale';
  key: string;
  runId?: number;
  workflow?: string;
  sha?: string;
  ageMs: number;
}

export interface QueueWatchVerdict {
  incidents: QueueIncident[];
  mainSha: string | null;
  liveSha: string | null;
  checkedAt: string;
}

const ageMs = (nowMs: number, iso: string): number | null => {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : nowMs - parsed;
};

export function evaluateQueueWatch(facts: QueueWatchFacts): QueueWatchVerdict {
  const nowMs = facts.now.getTime();
  const incidents: QueueIncident[] = [];

  for (const run of facts.runs) {
    if (!CRITICAL_WORKFLOWS.includes(run.workflow as (typeof CRITICAL_WORKFLOWS)[number])) continue;
    if (run.status !== 'queued' && run.status !== 'pending') continue;
    const age = ageMs(nowMs, run.createdAt);
    if (age !== null && age > QUEUE_STUCK_AFTER_MS) {
      incidents.push({
        kind: 'queue_stuck',
        key: `queue-stuck:${run.id}`,
        runId: run.id,
        workflow: run.workflow,
        ageMs: age,
      });
    }
  }

  const pushes = facts.runs
    .filter((run) => run.event === 'push' && run.headSha)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const mainSha = pushes[0]?.headSha ?? null;
  if (mainSha && facts.liveSha && facts.liveSha !== mainSha) {
    const pushAge = ageMs(nowMs, pushes[0].createdAt);
    if (pushAge !== null && pushAge > DEPLOY_STALE_AFTER_MS) {
      incidents.push({
        kind: 'deploy_stale',
        key: `deploy-stale:${mainSha}`,
        sha: mainSha,
        ageMs: pushAge,
      });
    }
  }

  return { incidents, mainSha, liveSha: facts.liveSha, checkedAt: facts.now.toISOString() };
}

type WatchDb = { from: (table: string) => any };

export interface QueueWatchDeps {
  listRuns?: () => Promise<QueueRunFact[]>;
  fetchLiveSha?: () => Promise<string | null>;
  cancelRun?: (runId: number) => Promise<unknown>;
  dispatch?: (workflowFile: string, inputs: Record<string, unknown>) => Promise<unknown>;
  listJobs?: (runId: number) => Promise<Array<{ id: number; status: string }>>;
  wake?: (jobId: number) => Promise<unknown>;
}

async function defaultFetchLiveSha(): Promise<string | null> {
  try {
    const resp = await fetch('https://www.elevateforhumanity.org/api/version', {
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) return null;
    const body = (await resp.json()) as { commitSha?: unknown };
    return typeof body.commitSha === 'string' ? body.commitSha : null;
  } catch {
    return null;
  }
}

async function defaultWake(jobId: number): Promise<unknown> {
  // Self-held credentials only (owner standard): the waker URL is
  // config, the wake secret is a platform secret — env may override
  // in local/dev, production reads platform_secrets.
  const url = process.env.RUNNER_WAKER_URL?.trim();
  let secret = process.env.RUNNER_WAKE_SECRET?.trim();
  if (!secret) {
    const { getSecret } = await import('@/lib/secrets');
    secret = (await getSecret('RUNNER_WAKE_SECRET'))?.trim();
  }
  if (!url || !secret) throw new Error('RUNNER_WAKER_NOT_CONFIGURED');
  const resp = await fetch(`${url.replace(/\/$/, '')}/wake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Wake-Secret': secret },
    body: JSON.stringify({ job_id: jobId }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!resp.ok) throw new Error(`RUNNER_WAKER_HTTP_${resp.status}`);
  return resp.json();
}

/**
 * One watcher pass: read the run queue, evaluate, remedy each fresh
 * incident (cancel + re-dispatch, plus a waker wake for stuck tick
 * jobs), persist the heartbeat, notify once per incident.
 */
export async function recordQueueWatch(
  db: WatchDb,
  now: Date = new Date(),
  deps: QueueWatchDeps = {},
): Promise<QueueWatchVerdict & { recorded: boolean; remedied: string[] }> {
  const listRuns = deps.listRuns ?? (async () => {
    const { listRecentRuns } = await import('@/lib/devstudio/github-workflows');
    return (await listRecentRuns(50)) as QueueRunFact[];
  });
  const fetchLiveSha = deps.fetchLiveSha ?? defaultFetchLiveSha;
  const cancelRun = deps.cancelRun ?? (async (runId: number) => {
    const { cancelWorkflowRun } = await import('@/lib/devstudio/github-workflows');
    return cancelWorkflowRun(runId);
  });
  const dispatch = deps.dispatch ?? (async (workflowFile: string, inputs: Record<string, unknown>) => {
    const { dispatchWorkflow } = await import('@/lib/devstudio/github-workflows');
    return dispatchWorkflow(workflowFile, inputs);
  });
  const listJobs = deps.listJobs ?? (async (runId: number) => {
    const { getRun } = await import('@/lib/devstudio/github-workflows');
    const run = await getRun(String(runId));
    return run.jobs as Array<{ id: number; status: string }>;
  });
  const wake = deps.wake ?? defaultWake;

  const [runs, liveSha] = await Promise.all([listRuns(), fetchLiveSha()]);
  const verdict = evaluateQueueWatch({ now, runs, liveSha });

  const { data: agent, error: agentError } = await db
    .from('ai_agents')
    .select('id,metadata')
    .eq('slug', 'paris')
    .maybeSingle();
  if (agentError) throw new Error(`QUEUE_WATCH_AGENT_READ_FAILED: ${agentError.message}`);
  const prior = (agent?.metadata as Record<string, any> | null)?.queue_watch ?? null;
  const priorRemedies: Record<string, string> = prior?.remedies ?? {};

  const remedied: string[] = [];
  const remedies: Record<string, string> = { ...priorRemedies };
  for (const incident of verdict.incidents) {
    const last = priorRemedies[incident.key] ? Date.parse(priorRemedies[incident.key]) : NaN;
    if (!Number.isNaN(last) && now.getTime() - last <= QUEUE_REMEDY_GUARD_MS) continue;
    try {
      if (incident.kind === 'queue_stuck' && incident.runId && incident.workflow) {
        await cancelRun(incident.runId);
        await dispatch(incident.workflow, {});
        if (incident.workflow === 'paris-code-repair.yml') {
          const jobs = await listJobs(incident.runId).catch(() => []);
          for (const job of jobs) {
            if (job.status === 'queued' || job.status === 'pending') {
              await wake(job.id).catch((error) => {
                logger.error('[PARIS] queue watch wake failed', error);
              });
            }
          }
        }
      } else if (incident.kind === 'deploy_stale') {
        await dispatch(DEPLOY_COORDINATION_WORKFLOW, {});
      }
      remedies[incident.key] = now.toISOString();
      remedied.push(incident.key);
    } catch (error) {
      logger.error('[PARIS] queue watch remedy failed', error);
    }
  }

  let recorded = false;
  if (agent) {
    const watch = {
      last_watch_at: now.toISOString(),
      main_sha: verdict.mainSha,
      live_sha: verdict.liveSha,
      incidents: verdict.incidents.map((i) => i.key),
      remedied,
      remedies,
    };
    const { error: updateError } = await db
      .from('ai_agents')
      .update({
        metadata: { ...(agent.metadata ?? {}), queue_watch: watch },
        updated_at: now.toISOString(),
      })
      .eq('id', agent.id);
    if (updateError) throw new Error(`QUEUE_WATCH_HEARTBEAT_WRITE_FAILED: ${updateError.message}`);
    recorded = true;
  } else {
    logger.error('[PARIS] queue watch: no ai_agents row with slug=paris — heartbeat not recorded');
  }

  for (const incident of verdict.incidents) {
    if (!remedied.includes(incident.key)) continue;
    const { error: notifyError } = await db.from('notifications').upsert(
      {
        type: 'queue_watch_stuck',
        title: 'A critical job sat in the queue and was re-fired',
        message:
          incident.kind === 'queue_stuck'
            ? `Workflow ${incident.workflow} run ${incident.runId} sat queued ` +
              `for ${Math.round(incident.ageMs / 60000)} minutes without starting. The watcher cancelled it, ` +
              're-dispatched the workflow on main, and woke the JIT runner service for any still-queued tick jobs.'
            : `The live site still does not serve the current main tip (${incident.sha}) ` +
              `${Math.round(incident.ageMs / 60000)} minutes after it landed. The watcher re-dispatched ` +
              'the deployment-coordination workflow.',
        metadata: { agent: 'PARIS', role: 'REPAIR', incident: incident.key },
        idempotency_key: incident.key,
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    );
    if (notifyError) logger.error('[PARIS] failed to record queue-watch alarm', notifyError);
  }

  return { ...verdict, recorded, remedied };
}
