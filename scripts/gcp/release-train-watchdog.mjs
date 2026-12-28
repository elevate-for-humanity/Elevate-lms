// Release Train Watchdog (owner directive, Dec 26, 2026): a frozen
// release train must clear itself — detect -> re-dispatch -> verify,
// ledger-noted, never owner-paged.
//
// The failure shape this guards (release run 52008802951, Dec 26, 2026):
// the Marketing deploy job was cancelled mid-flight, the confirm job
// failed with no deployment to confirm, Admin/LMS/Store never ran, and
// the release-lock-release job sat queued for over an hour — so the run
// never reached a terminal state and the production release lock (the
// efh-production-release-lock tag) stayed held, silently blocking every
// later release.
//
// Trigger conditions (any one fires the guard):
//  1. STALE_LOCK — the release lock tag exists and the run it names is
//     terminal (completed, whatever the conclusion) or no longer exists.
//     A lock owned by a live run is never touched.
//  2. STALLED_TRAIN — the newest release run for the CURRENT main tip is
//     terminal-cancelled/failed, or has been non-terminal for longer
//     than STALL_MS with a job queued longer than JOB_QUEUE_STALL_MS,
//     and no fresher release run for the tip exists.
//  3. CONFIRM_WITHOUT_DEPLOY — a completed release run for the current
//     tip contains a failed "Confirm" job (a deploy died before its
//     confirmation), which is the cancelled-mid-flight signature.
//
// Progress guard (Dec 27, 2026): every "frozen" judgement below also
// requires NO job activity inside STALL_MS (see lastActivityMs). A
// release still completing jobs is alive however old it is. The first
// version of trigger 4 read "old run + one cancelled job" as a corpse
// and cancelled release 52150598793 at minute 60 — while its Admin
// deploy had completed a minute earlier and its Store image build was
// in flight — amputating the Store leg. Age plus a single cancelled
// job is not the corpse shape; silence is.
//
// Actions:
//  - STALE_LOCK: delete the lock tag (only after the owner run is proven
//    terminal), then re-read the ref to verify it is gone.
//  - STALLED_TRAIN / CONFIRM_WITHOUT_DEPLOY: dispatch
//    release-approved-google-web.yml for the current main tip, at most
//    one watchdog re-fire per tip per REFIRE_COOLDOWN_MS, then verify a
//    fresh release run for the tip exists.
// Every detection and action is printed as a RELEASE_TRAIN_WATCHDOG
// JSON ledger line. The guard never pages the owner and never acts on
// a lock or train owned by a live run.

export const RELEASE_WORKFLOW = 'release-approved-google-web.yml';
export const RELEASE_LOCK_REF = 'tags/efh-production-release-lock';
export const STALL_MS = 45 * 60_000;
export const JOB_QUEUE_STALL_MS = 20 * 60_000;
export const REFIRE_COOLDOWN_MS = 60 * 60_000;

const LOCK_MESSAGE = /^elevate-production-release-lock:v1:([a-f0-9]{40}):(\d+):(\d+)\s*$/;

export function parseLockMessage(message) {
  const match = LOCK_MESSAGE.exec(String(message ?? ''));
  if (!match) return null;
  return { sha: match[1], runId: Number(match[2]), runAttempt: Number(match[3]) };
}

const TERMINAL = new Set(['completed']);
const isTerminalRun = (run) => TERMINAL.has(run?.status);
const isLiveRun = (run) => run && !isTerminalRun(run);

/** Newest sign of life for a run: the latest job start/completion stamp,
 * or the run's own updated_at (GitHub bumps it on every job transition).
 * A run with activity inside STALL_MS is progressing, not frozen. The
 * Dec 26 corpse this guard exists for had no activity for over an
 * hour; that silence is what "frozen" must mean. */
export function lastActivityMs(run, jobs) {
  let latest = Date.parse(run?.updated_at ?? '') || 0;
  for (const j of jobs ?? []) {
    const stamp = Date.parse(j?.completed_at ?? j?.started_at ?? '') || 0;
    if (stamp > latest) latest = stamp;
  }
  return latest;
}
const isQuiet = (run, jobs, now) => now - lastActivityMs(run, jobs) > STALL_MS;

/** Pure decision core: given the observed world, what must the guard do?
 * world = {
 *   tip: string,                       // current main SHA
 *   lock: null | {sha, runId, runAttempt},
 *   lockOwnerRun: null | run,          // the run the lock names (null = gone)
 *   releases: run[],                   // recent release runs, newest first
 *   jobsByRun: Map<runId, job[]>,      // jobs for the newest tip release
 *   now: number,
 * }
 * run = {id, status, conclusion, head_sha, created_at, updated_at}
 * job = {name, status, conclusion, started_at, completed_at}
 */
export function decide(world) {
  const actions = [];
  const { tip, lock, lockOwnerRun, releases, jobsByRun, now } = world;

  // 1. STALE_LOCK — lock held by a terminal (or vanished) run.
  if (lock && (!lockOwnerRun || isTerminalRun(lockOwnerRun))) {
    actions.push({ type: 'free-stale-lock', reason: 'STALE_LOCK', lockRunId: lock.runId });
  }

  // 4. FROZEN_LOCK_OWNER — the lock's owning run is not terminal but is
  // dead: older than the stall window, SILENT for the whole stall
  // window (no job started or completed inside it), with a cancelled
  // job or a job still queued (the exact Dec 26 shape — the run never
  // terminates, so trigger 1 can never fire for it). Cancel the corpse,
  // free its lock, and re-fire for the current tip. The silence
  // requirement is the Dec 27 fix: a progressing owner whose jobs are
  // still completing can never be cancelled here, however old it is
  // and however many stray jobs were cancelled along the way.
  if (lock && lockOwnerRun && !isTerminalRun(lockOwnerRun)) {
    const ownerJobs = jobsByRun.get(lockOwnerRun.id) ?? [];
    const ownerAge = now - Date.parse(lockOwnerRun.created_at);
    const ownerCancelled = ownerJobs.some(
      (j) => j.status === 'completed' && j.conclusion === 'cancelled',
    );
    const ownerLongQueued = ownerJobs.some((j) => j.status === 'queued') && ownerAge > STALL_MS;
    const ownerQuiet = isQuiet(lockOwnerRun, ownerJobs, now);
    if (ownerAge > STALL_MS && ownerQuiet && (ownerCancelled || ownerLongQueued)) {
      actions.push({ type: 'cancel-run', reason: 'FROZEN_LOCK_OWNER', runId: lockOwnerRun.id });
      actions.push({ type: 'free-stale-lock', reason: 'FROZEN_LOCK_OWNER', lockRunId: lock.runId });
      actions.push({ type: 'refire-release', reason: 'FROZEN_LOCK_OWNER', forRunId: lockOwnerRun.id, sha: tip });
      return actions;
    }
  }

  const tipReleases = releases.filter((r) => r.head_sha === tip);
  const newest = tipReleases[0] ?? null;

  if (newest) {
    const jobs = jobsByRun.get(newest.id) ?? [];
    // 3. CONFIRM_WITHOUT_DEPLOY — a confirm job failed on a completed run.
    const confirmFailed = jobs.some(
      (j) => j.status === 'completed' && j.conclusion === 'failure' && /confirm/i.test(j.name),
    );
    // 2a. Terminal-cancelled/failed newest run for the tip.
    const terminalBad =
      isTerminalRun(newest) && ['cancelled', 'failure'].includes(newest.conclusion ?? '');
    // 2b. Frozen run: non-terminal past STALL_MS with a long-queued job,
    // or a cancelled job while the run itself never terminated — and,
    // per the Dec 27 progress guard, silent for the whole stall
    // window. A run whose jobs are still completing is not frozen,
    // and a failed Confirm job on a run still deploying its other
    // apps is a mid-flight signal, not a verdict: trigger 3 likewise
    // requires silence before it may re-fire over a live run. (A
    // terminal run is judged by terminalBad alone; its last activity
    // is its end, however recent.)
    const ageMs = now - Date.parse(newest.created_at);
    const quiet = isQuiet(newest, jobs, now);
    const longQueuedJob = jobs.some(
      (j) => j.status === 'queued' && ageMs > STALL_MS,
    );
    const cancelledJob = jobs.some(
      (j) => j.status === 'completed' && j.conclusion === 'cancelled',
    );
    const frozen = !isTerminalRun(newest) && ageMs > STALL_MS && quiet && (longQueuedJob || cancelledJob);

    if (terminalBad || frozen || (confirmFailed && quiet)) {
      const lastRefire = tipReleases.find(
        (r) => r.watchdog_refire === true,
      );
      const cooledDown =
        !lastRefire || now - Date.parse(lastRefire.created_at) > REFIRE_COOLDOWN_MS;
      // A completed-success run needs no re-fire even if a stray confirm
      // job failed after success was already established elsewhere; the
      // cancelled-mid-flight shape never concludes success.
      if (newest.conclusion !== 'success' && cooledDown) {
        actions.push({
          type: 'refire-release',
          reason: confirmFailed ? 'CONFIRM_WITHOUT_DEPLOY' : 'STALLED_TRAIN',
          forRunId: newest.id,
          sha: tip,
        });
      }
    }
  } else {
    // No release at all for the current tip and the tip is not brand new:
    // the director should have fired one; if the tip is older than the
    // stall window with zero releases, that is a stalled train too.
    actions.push({ type: 'observe', reason: 'NO_RELEASE_FOR_TIP' });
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
  if (!response.ok) throw Error(`WATCHDOG_GITHUB_HTTP_${response.status}:${path}`);
  return response.status === 204 ? {} : response.json();
}

function ledger(event) {
  console.log(`RELEASE_TRAIN_WATCHDOG ${JSON.stringify({ at: new Date().toISOString(), ...event })}`);
}

export async function runWatchdog({ token, repo, now = Date.now(), dryRun = false }) {
  const repoPath = `/repos/${repo}`;
  const tipSha = (await gh(token, 'GET', `${repoPath}/commits/main`))?.sha;
  if (!tipSha) throw Error('WATCHDOG_TIP_UNREADABLE');

  // Lock state: the ref, then the annotated tag's message, then its run.
  let lock = null;
  let lockOwnerRun = null;
  const ref = await gh(token, 'GET', `${repoPath}/git/ref/${RELEASE_LOCK_REF}`);
  if (ref?.object?.sha) {
    const tag = await gh(token, 'GET', `${repoPath}/git/tags/${ref.object.sha}`);
    lock = parseLockMessage(tag?.message);
    if (lock) {
      lockOwnerRun = await gh(token, 'GET', `${repoPath}/actions/runs/${lock.runId}`);
    }
  }

  const runsPage = await gh(
    token, 'GET',
    `${repoPath}/actions/workflows/${RELEASE_WORKFLOW}/runs?per_page=15`,
  );
  const releases = (runsPage?.workflow_runs ?? []).map((r) => ({
    id: r.id, status: r.status, conclusion: r.conclusion,
    head_sha: r.head_sha, created_at: r.created_at, updated_at: r.updated_at,
    watchdog_refire: String(r.display_title ?? '').includes('watchdog') || undefined,
  }));

  const jobsByRun = new Map();
  const fetchJobs = async (runId) => {
    const jobsPage = await gh(token, 'GET', `${repoPath}/actions/runs/${runId}/jobs?per_page=100`);
    jobsByRun.set(runId, (jobsPage?.jobs ?? []).map((j) => ({
      name: j.name, status: j.status, conclusion: j.conclusion, started_at: j.started_at,
      completed_at: j.completed_at,
    })));
  };
  const newestTip = releases.find((r) => r.head_sha === tipSha);
  if (newestTip) await fetchJobs(newestTip.id);
  if (lockOwnerRun && lockOwnerRun.id !== newestTip?.id) await fetchJobs(lockOwnerRun.id);

  const actions = decide({ tip: tipSha, lock, lockOwnerRun, releases, jobsByRun, now });
  ledger({ event: 'scan', tip: tipSha, lockRunId: lock?.runId ?? null, newestTipRelease: newestTip?.id ?? null, actions: actions.map((a) => a.type) });

  for (const action of actions) {
    if (action.type === 'cancel-run') {
      if (dryRun) { ledger({ event: 'would-cancel-run', ...action }); continue; }
      await gh(token, 'POST', `${repoPath}/actions/runs/${action.runId}/cancel`);
      // Give the cancellation a moment to settle before the lock is
      // freed and the train re-fired behind it.
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      const after = await gh(token, 'GET', `${repoPath}/actions/runs/${action.runId}`);
      ledger({ event: 'cancelled-run', ...action, verified: after?.status === 'completed' });
    }
    if (action.type === 'free-stale-lock') {
      if (dryRun) { ledger({ event: 'would-free-stale-lock', ...action }); continue; }
      await gh(token, 'DELETE', `${repoPath}/git/refs/${RELEASE_LOCK_REF}`);
      const after = await gh(token, 'GET', `${repoPath}/git/ref/${RELEASE_LOCK_REF}`);
      ledger({ event: 'freed-stale-lock', ...action, verified: after === null });
    }
    if (action.type === 'refire-release') {
      if (dryRun) { ledger({ event: 'would-refire-release', ...action }); continue; }
      await gh(token, 'POST', `${repoPath}/actions/workflows/${RELEASE_WORKFLOW}/dispatches`, {
        ref: 'main', inputs: { requested_sha: action.sha },
      });
      const check = await gh(token, 'GET', `${repoPath}/actions/workflows/${RELEASE_WORKFLOW}/runs?per_page=5`);
      const fresh = (check?.workflow_runs ?? []).some(
        (r) => r.head_sha === action.sha && r.id !== action.forRunId && !isTerminalRun(r),
      );
      ledger({ event: 'refired-release', ...action, verified: fresh });
    }
  }
  return actions;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY || 'elevate-for-humanity/Elevate-lms';
  if (!token) { console.error('RELEASE_TRAIN_WATCHDOG missing GH_TOKEN'); process.exit(1); }
  await runWatchdog({ token, repo, dryRun: process.argv.includes('--dry-run') });
}
