// Runner Queue Watchdog (owner corrective design, Dec 29, 2026).
//
// The gap this closes: three different watchers each covered one slice of
// the queue and none covered the general case.
//   - The runner waker (services/runner-waker) creates a JIT self-hosted
//     runner per workflow_job webhook, and PARIS's in-platform queue-watch
//     (lib/ai/paris/queue-watch.ts) re-wakes queued jobs — but ONLY for
//     paris-code-repair.yml, and its remedy family is wake-only: it never
//     cancels or replaces a run, by design.
//   - The Release Train Watchdog covers only the release controller and
//     its lock.
//   - The Sweep Watchdog covers only cron-scheduler silence.
// So a run whose job sat queued for hours with no runner ever assigned —
// the live shape on Dec 29, 2026: PARIS monitor tick run 52568548089,
// queued 16:53Z on [self-hosted, elevate-critical], still queued at
// 19:56Z, freed only by a hand-issued cancel from a chat — had no
// controlled recovery step at all.
//
// This watchdog is that step, on the same pattern as its siblings
// (detect -> act -> verify, ledger lines in this run's log, never a page,
// one scan per pass, runs read one page at a time and jobs read by run ID):
//
//   STALE_QUEUED — a run still in status `queued` QUEUE_STALE_MS after
//   creation, with NO job in progress (a job that started is working,
//   however slow; a run with any in-progress job is never touched), is
//   cancelled once and the cancellation is verified by read-back. The
//   workflow's own schedule/dispatch machinery re-fires its next tick on
//   its normal cadence — this watchdog creates no replacement work.
//
// Never touched, by construction:
//   - the release controller (release-approved-google-web.yml) and every
//     other in_progress run — the Release Train Watchdog owns that line;
//   - this watchdog's own runs;
//   - any run younger than QUEUE_STALE_MS.

export const QUEUE_STALE_MS = 60 * 60_000;
export const EXCLUDED_WORKFLOW_PATHS = new Set([
  '.github/workflows/release-approved-google-web.yml',
  '.github/workflows/runner-queue-watchdog.yml',
]);

/** Pure decision core.
 * world = {
 *   runs: run[],            // status=queued runs, one page, newest first
 *   jobsByRun: Map<id, job[]>,
 *   now: number,
 * }
 * run = {id, status, path, created_at}
 * job = {status}
 */
export function decide(world) {
  const { runs, jobsByRun, now } = world;
  const actions = [];
  for (const run of runs ?? []) {
    if (!run || run.status !== 'queued') continue;
    if (EXCLUDED_WORKFLOW_PATHS.has(run.path)) {
      actions.push({ type: 'observe', reason: 'EXCLUDED_WORKFLOW', runId: run.id });
      continue;
    }
    const ageMs = now - Date.parse(run.created_at);
    if (!Number.isFinite(ageMs) || ageMs <= QUEUE_STALE_MS) {
      actions.push({ type: 'observe', reason: 'QUEUE_YOUNG', runId: run.id, ageMs });
      continue;
    }
    const jobs = jobsByRun?.get(run.id) ?? [];
    if (jobs.some((j) => j && j.status === 'in_progress')) {
      actions.push({ type: 'observe', reason: 'JOB_IN_PROGRESS', runId: run.id, ageMs });
      continue;
    }
    // No job list read for this run means no evidence: fail closed.
    if (!jobsByRun?.has(run.id)) {
      actions.push({ type: 'observe', reason: 'JOBS_UNREAD', runId: run.id, ageMs });
      continue;
    }
    actions.push({ type: 'cancel-stale-queued', reason: 'STALE_QUEUED', runId: run.id, ageMs });
  }
  return actions;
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
  if (!response.ok && response.status !== 202) {
    throw Error(`RUNNER_QUEUE_WATCHDOG_GITHUB_HTTP_${response.status}:${path}`);
  }
  return response.status === 202 || response.status === 204 ? {} : response.json();
}

function ledger(event) {
  console.log(`RUNNER_QUEUE_WATCHDOG ${JSON.stringify({ at: new Date().toISOString(), ...event })}`);
}

export async function runWatchdog({ token, repo, now = Date.now(), dryRun = false }) {
  const repoPath = `/repos/${repo}`;
  // House API discipline (AGENTS.md): one page, per_page <= 30, no loop;
  // each candidate's jobs are then read by run ID, never by listing.
  const page = await gh(token, 'GET', `${repoPath}/actions/runs?status=queued&per_page=30&page=1`);
  const runs = (page?.workflow_runs ?? []).map((r) => ({
    id: r.id, status: r.status, path: r.path, created_at: r.created_at,
  }));

  const jobsByRun = new Map();
  for (const run of runs) {
    if (EXCLUDED_WORKFLOW_PATHS.has(run.path)) continue;
    if (now - Date.parse(run.created_at) <= QUEUE_STALE_MS) continue;
    const jobsPage = await gh(token, 'GET', `${repoPath}/actions/runs/${run.id}/jobs?per_page=100`);
    jobsByRun.set(run.id, (jobsPage?.jobs ?? []).map((j) => ({ status: j.status })));
  }

  const actions = decide({ runs, jobsByRun, now });
  ledger({
    event: 'scan',
    queuedRuns: runs.length,
    actions: actions.map((a) => a.type),
    reasons: actions.map((a) => a.reason),
  });

  for (const action of actions) {
    if (action.type !== 'cancel-stale-queued') continue;
    if (dryRun) { ledger({ event: 'would-cancel-stale-queued', ...action }); continue; }
    await gh(token, 'POST', `${repoPath}/actions/runs/${action.runId}/cancel`);
    const after = await gh(token, 'GET', `${repoPath}/actions/runs/${action.runId}`);
    ledger({
      event: 'cancelled-stale-queued', ...action,
      verified: after?.status === 'completed' && after?.conclusion === 'cancelled',
    });
  }
  return actions;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY || 'elevate-for-humanity/Elevate-lms';
  if (!token) { console.error('RUNNER_QUEUE_WATCHDOG missing GH_TOKEN'); process.exit(1); }
  await runWatchdog({ token, repo, dryRun: process.argv.includes('--dry-run') });
}
