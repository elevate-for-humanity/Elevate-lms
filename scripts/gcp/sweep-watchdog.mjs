// Sweep Watchdog (owner directive, Dec 27, 2026 — crew-compatibility
// repair): the queue-processors sweep must never go silent again —
// detect -> re-dispatch -> verify, ledger-noted, never owner-paged.
//
// The failure shape this guards (Dec 27, 2026): GitHub's scheduled
// triggers for cron-scheduler.yml stopped producing runs after run
// 52043265307 (2026-12-27T02:17:07Z) while the workflow stayed
// "active" with its schedule intact. The */5-minute queue-processors
// job (agent-queue-drain + ai-lanes-drain + the PARIS tick and queue
// detector) is the clock backstop for every crew lane; with it dead,
// 63 pending PARIS crew pieces sat unattempted for hours and ZORA's
// compliance producer never ran — silently. Nothing watched the
// watcher. This guard is that watch, built on the Release Train
// Watchdog pattern (scripts/gcp/release-train-watchdog.mjs).
//
// Trigger condition:
//  SWEEP_SILENT — the newest cron-scheduler run of any kind is older
//  than SILENCE_MS (the sweep ticks every 5 minutes, so 15 minutes
//  of silence means at least two ticks never happened) and no
//  cron-scheduler run is live right now.
//
// Action:
//  - SWEEP_SILENT: dispatch cron-scheduler.yml once with
//    job=ai-lanes-drain (the dispatch input that runs the
//    queue-processors job: both queue drains, the PARIS repair tick,
//    and the queue detector), at most one watchdog re-fire per
//    REFIRE_COOLDOWN_MS, then verify a fresh run exists.
// A live run is never duplicated and never touched. Every detection
// and action is printed as a SWEEP_WATCHDOG JSON ledger line.

export const SCHEDULER_WORKFLOW = 'cron-scheduler.yml';
export const SILENCE_MS = 15 * 60_000;
export const REFIRE_COOLDOWN_MS = 30 * 60_000;
export const REFIRE_JOB = 'ai-lanes-drain';

const isLiveRun = (run) => run && run.status !== 'completed';

/** Pure decision core: given the observed world, what must the guard do?
 * world = {
 *   runs: run[],   // recent cron-scheduler runs, newest first
 *   now: number,
 * }
 * run = {id, status, conclusion, event, created_at, updated_at}
 */
export function decide(world) {
  const { runs, now } = world;
  const newest = runs[0] ?? null;

  // A live run (queued or in progress) is the sweep doing its work —
  // never duplicate it, whatever its age.
  const live = runs.find((r) => isLiveRun(r));
  if (live) return [{ type: 'observe', reason: 'SWEEP_LIVE', runId: live.id }];

  if (!newest) return [{ type: 'observe', reason: 'NO_RUNS_VISIBLE' }];

  const silenceMs = now - Date.parse(newest.created_at);
  if (silenceMs <= SILENCE_MS) {
    return [{ type: 'observe', reason: 'SWEEP_HEALTHY', silenceMs }];
  }

  // Silent past the threshold. Re-fire at most once per cooldown: a
  // workflow_dispatch run younger than the cooldown means someone
  // (this guard or a human) already re-fired into the silence.
  const lastDispatch = runs.find((r) => r.event === 'workflow_dispatch');
  const cooledDown =
    !lastDispatch || now - Date.parse(lastDispatch.created_at) > REFIRE_COOLDOWN_MS;
  if (!cooledDown) {
    return [{ type: 'observe', reason: 'REFIRE_COOLDOWN', silenceMs }];
  }
  return [{ type: 'refire-sweep', reason: 'SWEEP_SILENT', silenceMs, lastRunId: newest.id }];
}

async function gh(token, method, path, body) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw Error(`SWEEP_WATCHDOG_GITHUB_HTTP_${response.status}:${path}`);
  return response.status === 204 ? {} : response.json();
}

function ledger(event) {
  console.log(`SWEEP_WATCHDOG ${JSON.stringify({ at: new Date().toISOString(), ...event })}`);
}

export async function runWatchdog({ token, repo, now = Date.now(), dryRun = false }) {
  const repoPath = `/repos/${repo}`;
  const runsPage = await gh(
    token, 'GET',
    `${repoPath}/actions/workflows/${SCHEDULER_WORKFLOW}/runs?per_page=15`,
  );
  const runs = (runsPage?.workflow_runs ?? []).map((r) => ({
    id: r.id, status: r.status, conclusion: r.conclusion, event: r.event,
    created_at: r.created_at, updated_at: r.updated_at,
  }));

  const actions = decide({ runs, now });
  ledger({
    event: 'scan',
    newestRunId: runs[0]?.id ?? null,
    newestRunAt: runs[0]?.created_at ?? null,
    actions: actions.map((a) => a.type),
    reasons: actions.map((a) => a.reason),
  });

  for (const action of actions) {
    if (action.type !== 'refire-sweep') continue;
    if (dryRun) { ledger({ event: 'would-refire-sweep', ...action }); continue; }
    const beforeIds = new Set(runs.map((r) => r.id));
    await gh(token, 'POST', `${repoPath}/actions/workflows/${SCHEDULER_WORKFLOW}/dispatches`, {
      ref: 'main', inputs: { job: REFIRE_JOB },
    });
    const check = await gh(
      token, 'GET',
      `${repoPath}/actions/workflows/${SCHEDULER_WORKFLOW}/runs?per_page=5`,
    );
    const fresh = (check?.workflow_runs ?? []).find((r) => !beforeIds.has(r.id));
    ledger({ event: 'refired-sweep', ...action, verified: Boolean(fresh), freshRunId: fresh?.id ?? null });
  }
  return actions;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY || 'elevate-for-humanity/Elevate-lms';
  if (!token) { console.error('SWEEP_WATCHDOG missing GH_TOKEN'); process.exit(1); }
  await runWatchdog({ token, repo, dryRun: process.argv.includes('--dry-run') });
}
