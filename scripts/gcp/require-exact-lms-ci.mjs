import { pathToFileURL } from 'node:url';

const repository = 'elevate-for-humanity/Elevate-lms';
const shaPattern = /^[a-f0-9]{40}$/;
const requiredGate = 'CI Required Gate';
const workflowFile = '.github/workflows/ci.yml';

export function validateLmsReleaseIdentity(env) {
  // The release's pinned commit: REQUESTED_SHA names it (a release may pin
  // a tested commit behind the live tip); RELEASE_PINNED_SHA, when the
  // workflow publishes it, must agree. Legacy tip-pinned runs fall back to
  // GITHUB_SHA.
  const sha = env.REQUESTED_SHA || env.GITHUB_SHA;
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || !shaPattern.test(sha || '') ||
      (env.RELEASE_PINNED_SHA !== undefined && env.RELEASE_PINNED_SHA !== sha) ||
      !env.GH_TOKEN?.trim()) {
    throw new Error('LMS_RELEASE_CI_IDENTITY_REQUIRED');
  }
  return sha;
}

export async function inspectExactMainCI({ sha, token, request = fetch }) {
  if (!shaPattern.test(sha || '') || !token?.trim()) throw new Error('LMS_RELEASE_CI_IDENTITY_REQUIRED');
  // Transient GitHub failures (429/5xx, network errors, timeouts) retry with
  // bounded backoff; only the final failure surfaces, with its original error.
  const retryDelaysMs = [1000, 3000, 9000];
  async function api(path, attempt = 0) {
    let response;
    try {
      response = await request('https://api.github.com/repos/' + repository + '/' + path, {
        method: 'GET',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(15000),
      });
    } catch (error) {
      if (attempt < retryDelaysMs.length) {
        await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
        return api(path, attempt + 1);
      }
      throw error;
    }
    if (!response.ok) {
      if ((response.status === 429 || response.status >= 500) && attempt < retryDelaysMs.length) {
        await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
        return api(path, attempt + 1);
      }
      throw new Error('LMS_RELEASE_GITHUB_HTTP_' + response.status);
    }
    try {
      return await response.json();
    } catch (error) {
      if (attempt < retryDelaysMs.length) {
        await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
        return api(path, attempt + 1);
      }
      throw error;
    }
  }
  // This check judges the PINNED SHA's own CI only. It deliberately
  // does NOT re-check current main: the LMS deploys the release
  // controller's pinned revision so all services land on the same
  // SHA, and a merge landing mid-release supersedes the NEXT release,
  // not this one (owner order, Dec 25, 2026 — the former
  // LMS_RELEASE_MAIN_CHANGED rechecks here and in
  // resolve-main-release starved the LMS leg under continuous merge
  // flow while the other services advanced).

  // A protected workflow-token merge does not emit push-triggered workflows.
  // The signed PARIS reconciler dispatches the same full CI on exact main.
  const data = await api('actions/workflows/ci.yml/runs?head_sha=' + sha + '&per_page=50');
  if (!Array.isArray(data.workflow_runs)) throw new Error('LMS_RELEASE_CI_INVENTORY_UNAVAILABLE');
  const runs = data.workflow_runs
    .filter(run => run.head_sha === sha && ['push', 'workflow_dispatch'].includes(run.event) && run.name === 'CI' &&
      run.path === workflowFile && run.head_branch === 'main' && run.head_repository?.full_name === repository)
    .sort((a, b) => b.id - a.id || (b.run_attempt || 1) - (a.run_attempt || 1));
  if (!runs.length) return { status: 'pending', reason: 'LMS_RELEASE_EXACT_MAIN_CI_MISSING' };
  // Judge the SHA's CI evidence, not its newest attempt. CI's
  // concurrency group retains only the newest pending run per ref, so
  // under continuous merge flow a middle commit's queued CI is
  // CANCELLED by the next push — a cancellation is the absence of a
  // verdict, not a failure (Dec 25, 2026: the 18f9cf1 LMS leg died in
  // 18s on LMS_RELEASE_REQUIRED_CI_FAILED for a run whose conclusion
  // was 'cancelled'). Rules: a completed failure newer than any
  // success fails closed; a completed success stands unless a newer
  // failure supersedes it; cancellations alone leave the SHA pending
  // and name the newest cancelled run so the waiter can re-run it —
  // a re-run preserves the exact SHA, a fresh dispatch would not.
  const completed = runs.filter(run => run.status === 'completed');
  const newestSuccess = completed.find(run => run.conclusion === 'success');
  const newestFailure = completed.find(run => run.conclusion === 'failure');
  if (newestFailure && (!newestSuccess || newestFailure.id > newestSuccess.id))
    throw new Error('LMS_RELEASE_REQUIRED_CI_FAILED:' + newestFailure.id);
  if (!newestSuccess) {
    const inFlight = runs.find(run => run.status !== 'completed');
    if (inFlight) return { status: 'pending', reason: 'LMS_RELEASE_CI_PENDING', runId: inFlight.id };
    const cancelled = completed.find(run => run.conclusion === 'cancelled');
    if (cancelled) return { status: 'pending', reason: 'LMS_RELEASE_CI_CANCELLED', runId: cancelled.id, cancelledRunId: cancelled.id };
    return { status: 'pending', reason: 'LMS_RELEASE_EXACT_MAIN_CI_MISSING' };
  }
  const run = newestSuccess;

  const jobs = await api('actions/runs/' + run.id + '/jobs?per_page=100');
  if (!Array.isArray(jobs.jobs)) throw new Error('LMS_RELEASE_REQUIRED_JOBS_UNAVAILABLE');
  const gate = jobs.jobs.find(job => job.name === requiredGate);
  if (!gate) throw new Error('LMS_RELEASE_REQUIRED_GATE_MISSING');
  if (gate.status !== 'completed') return { status: 'pending', reason: 'LMS_RELEASE_REQUIRED_GATE_PENDING', runId: run.id };
  if (gate.conclusion !== 'success') throw new Error('LMS_RELEASE_REQUIRED_GATE_FAILED:' + run.id);

  return { status: 'verified', sha, runId: run.id, gate: requiredGate };
}

// ---------------------------------------------------------------------------
// Per-surface judging (owner ruling, Dec 30, 2026): "Change what a
// promotion can pin — it doesn't have to just be a green build.
// Anything that's red, let everything green pass, and red you fix
// after the green passes. Do not block a build because it's not fully
// green." Admission is per surface: a surface promotes when its OWN
// checks are green; a red shared check is quarantined (named,
// registered, repaired after) and holds no surface; a red in a
// surface's own checks holds THAT surface only, at its last good
// build, while the others promote on the same candidate.
//
// BLOCKING SHARED CHECKS (owner scrutiny, Dec 30, 2026 — the pasted
// line-by-line assessment, adopted by the owner): the ride-along rule
// above applies only to genuinely advisory shared checks. A shared
// check that vouches for the SECURITY, PRIVACY or FUNCTIONAL
// integrity of the whole build cannot be bypassed by per-surface
// admission: when one of those is red, EVERY surface holds at its
// current build — the store included, although it has no app check
// of its own — and promotion resumes on the first build where it is
// green. The judge
// below reads the same judged CI run inspectExactMainCI selects —
// newest completed failure supersedes an older success, a completed
// success stands, cancellations are the absence of a verdict — and
// classifies that run's jobs: each app's TypeScript job belongs to
// that app; every other job except the Required Gate rollup is
// shared. The store has no app-specific CI job, so its verdict rides
// on the shared jobs alone (its deploy build remains its own gate).
export const RELEASE_SURFACES = ['marketing', 'admin', 'lms', 'store'];
const surfaceAppJobs = {
  marketing: ['TypeScript — marketing'],
  admin: ['TypeScript — admin'],
  lms: ['TypeScript — lms'],
  store: [],
};

// The shared CI checks that BLOCK every surface when red (owner
// scrutiny, Dec 30, 2026 — see the header). CI Preflight carries the
// dependency security audit (pnpm audit --audit-level high), the
// release security gate source contracts, and the authorization,
// privacy and payment regression suites; Functional Tests & Repo
// Hygiene is the functional suite; Schema Contract Gate and the two
// database contract jobs vouch for schema and data integrity. 'Lint'
// is the one genuinely advisory shared check in the CI workflow and
// may still ride quarantined.
export const BLOCKING_SHARED_JOBS = [
  'CI Preflight',
  'Functional Tests & Repo Hygiene',
  'Schema Contract Gate',
  'Canonical Enrollment Database',
  'Website edit transactions',
];
export const isBlockingSharedJob = name => BLOCKING_SHARED_JOBS.includes(name);

async function surfaceApiJson(request, token, path) {
  const retryDelaysMs = [1000, 3000, 9000];
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await request('https://api.github.com/repos/' + repository + '/' + path, {
        method: 'GET',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(15000),
      });
    } catch (error) {
      if (attempt < retryDelaysMs.length) {
        await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
        continue;
      }
      throw error;
    }
    if (!response.ok) {
      if ((response.status === 429 || response.status >= 500) && attempt < retryDelaysMs.length) {
        await new Promise(resolve => setTimeout(resolve, retryDelaysMs[attempt]));
        continue;
      }
      throw new Error('LMS_RELEASE_GITHUB_HTTP_' + response.status);
    }
    return response.json();
  }
}

// Judge one exact SHA's CI per surface. Returns the same pending
// contract as inspectExactMainCI when no completed verdict exists;
// otherwise { status: 'judged', runId, conclusion, surfaces,
// failingJobs, sharedFailures } — or { status: 'unevidenced' } when a
// completed failure run's job inventory is empty and nothing can be
// classified from it (fail closed: no surface is promotable on
// evidence that does not exist).
export async function inspectSurfaceMainCI({ sha, token, request = fetch }) {
  if (!shaPattern.test(sha || '') || !token?.trim()) throw new Error('LMS_RELEASE_CI_IDENTITY_REQUIRED');
  const data = await surfaceApiJson(request, token, 'actions/workflows/ci.yml/runs?head_sha=' + sha + '&per_page=50');
  if (!Array.isArray(data.workflow_runs)) throw new Error('LMS_RELEASE_CI_INVENTORY_UNAVAILABLE');
  const runs = data.workflow_runs
    .filter(run => run.head_sha === sha && ['push', 'workflow_dispatch'].includes(run.event) && run.name === 'CI' &&
      run.path === workflowFile && run.head_branch === 'main' && run.head_repository?.full_name === repository)
    .sort((a, b) => b.id - a.id || (b.run_attempt || 1) - (a.run_attempt || 1));
  if (!runs.length) return { status: 'pending', reason: 'LMS_RELEASE_EXACT_MAIN_CI_MISSING' };
  const completed = runs.filter(run => run.status === 'completed');
  const newestSuccess = completed.find(run => run.conclusion === 'success');
  const newestFailure = completed.find(run => run.conclusion === 'failure');
  if (!newestSuccess && !newestFailure) {
    const inFlight = runs.find(run => run.status !== 'completed');
    if (inFlight) return { status: 'pending', reason: 'LMS_RELEASE_CI_PENDING', runId: inFlight.id };
    const cancelled = completed.find(run => run.conclusion === 'cancelled');
    if (cancelled) return { status: 'pending', reason: 'LMS_RELEASE_CI_CANCELLED', runId: cancelled.id, cancelledRunId: cancelled.id };
    return { status: 'pending', reason: 'LMS_RELEASE_EXACT_MAIN_CI_MISSING' };
  }
  const judged = (newestFailure && (!newestSuccess || newestFailure.id > newestSuccess.id)) ? newestFailure : newestSuccess;
  const jobsData = await surfaceApiJson(request, token, 'actions/runs/' + judged.id + '/jobs?per_page=100');
  if (!Array.isArray(jobsData.jobs)) throw new Error('LMS_RELEASE_REQUIRED_JOBS_UNAVAILABLE');
  const jobs = jobsData.jobs;
  if (judged.conclusion === 'success') {
    const gate = jobs.find(job => job.name === requiredGate);
    if (!gate) throw new Error('LMS_RELEASE_REQUIRED_GATE_MISSING');
    if (gate.status !== 'completed') return { status: 'pending', reason: 'LMS_RELEASE_REQUIRED_GATE_PENDING', runId: judged.id };
    if (gate.conclusion !== 'success') throw new Error('LMS_RELEASE_REQUIRED_GATE_FAILED:' + judged.id);
    return {
      status: 'judged', sha, runId: judged.id, conclusion: 'success',
      surfaces: Object.fromEntries(RELEASE_SURFACES.map(surface => [surface, { state: 'green', failedAppJobs: [], sharedFailures: [], blockingSharedFailures: [] }])),
      failingJobs: [], sharedFailures: [],
    };
  }
  if (!jobs.length) return { status: 'unevidenced', runId: judged.id, conclusion: 'failure' };
  const appJobSurface = new Map();
  for (const [surface, names] of Object.entries(surfaceAppJobs)) {
    for (const name of names) appJobSurface.set(name, surface);
  }
  const failingJobs = [];
  const sharedFailures = [];
  let sharedUnevidenced = false;
  for (const job of jobs) {
    if (job.name === requiredGate) continue;
    const surface = appJobSurface.get(job.name);
    if (job.conclusion === 'failure') {
      failingJobs.push({ name: job.name, id: job.id, kind: surface ? 'app' : 'shared', ...(surface ? { surface } : { blocking: isBlockingSharedJob(job.name) }) });
      if (!surface) sharedFailures.push({ name: job.name, id: job.id, blocking: isBlockingSharedJob(job.name) });
    } else if (!surface && job.conclusion !== 'success') {
      sharedUnevidenced = true;
    }
  }
  const blockingSharedFailures = sharedFailures.filter(job => job.blocking).map(job => job.name);
  const surfaces = {};
  for (const surface of RELEASE_SURFACES) {
    const ownNames = surfaceAppJobs[surface] ?? [];
    const failedAppJobs = failingJobs.filter(job => job.kind === 'app' && job.surface === surface).map(job => job.name);
    const ownJobs = jobs.filter(job => ownNames.includes(job.name));
    let state;
    if (failedAppJobs.length) state = 'red';
    else if (blockingSharedFailures.length) state = 'blocked';
    else if (ownNames.length && (ownJobs.length !== ownNames.length || ownJobs.some(job => job.conclusion !== 'success'))) state = 'unevidenced';
    else if (sharedUnevidenced) state = 'unevidenced';
    else state = sharedFailures.length ? 'quarantined' : 'green';
    surfaces[surface] = { state, failedAppJobs, sharedFailures: sharedFailures.map(job => job.name), blockingSharedFailures };
  }
  return { status: 'judged', sha, runId: judged.id, conclusion: 'failure', surfaces, failingJobs, sharedFailures };
}

export async function requireExactLmsCI(
  env = process.env,
  { request = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
    attempts = 180, intervalMs = 20000 } = {},
) {
  const sha = validateLmsReleaseIdentity(env);
  const rerunAttempted = new Set();
  // A cancelled exact-SHA CI is re-run once per run id: the re-run
  // keeps the same head SHA, so the release's evidence can still be
  // produced after CI's concurrency group discarded the queued run.
  async function rerunCancelledOnce(state) {
    if (state?.reason !== 'LMS_RELEASE_CI_CANCELLED' || !state.cancelledRunId || rerunAttempted.has(state.cancelledRunId)) return;
    rerunAttempted.add(state.cancelledRunId);
    try {
      await request('https://api.github.com/repos/' + repository + '/actions/runs/' + state.cancelledRunId + '/rerun', {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Authorization': 'Bearer ' + env.GH_TOKEN,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(15000),
      });
    } catch { /* A refused re-run leaves the wait to time out closed. */ }
  }
  // Per-surface mode (owner ruling, Dec 30, 2026): when RELEASE_SURFACE
  // names a surface, this gate verifies THAT surface's verdict on the
  // pinned SHA instead of demanding a fully green build — the LMS leg
  // of a per-surface release must not re-impose the all-or-nothing
  // rule the owner retired. The surface's own red still refuses it,
  // and every other caller (no RELEASE_SURFACE) keeps the exact
  // full-CI behavior below, unchanged. A 'blocked' verdict (a
  // security/privacy/functional shared check red — owner scrutiny,
  // Dec 30, 2026) refuses the surface exactly like its own red.
  const surface = RELEASE_SURFACES.includes(env.RELEASE_SURFACE || '') ? env.RELEASE_SURFACE : null;
  if (surface) {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const state = await inspectSurfaceMainCI({ sha, token: env.GH_TOKEN, request });
      if (state.status === 'judged') {
        const verdict = state.surfaces[surface];
        if (verdict.state === 'green' || verdict.state === 'quarantined') {
          return { status: 'verified', sha, runId: state.runId, surface, surfaceState: verdict.state };
        }
        if (verdict.state === 'red' || verdict.state === 'blocked') throw new Error('LMS_RELEASE_SURFACE_CI_FAILED:' + state.runId);
        // 'unevidenced' is the absence of a verdict for this surface:
        // keep waiting, exactly like a pending run.
      }
      await rerunCancelledOnce(state);
      if (attempt < attempts) await sleep(intervalMs);
    }
    throw new Error('LMS_RELEASE_REQUIRED_CI_TIMEOUT');
  }
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const state = await inspectExactMainCI({ sha, token: env.GH_TOKEN, request });
    if (state.status === 'verified') return state;
    await rerunCancelledOnce(state);
    if (attempt < attempts) await sleep(intervalMs);
  }
  throw new Error('LMS_RELEASE_REQUIRED_CI_TIMEOUT');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await requireExactLmsCI()));
  } catch (error) {
    console.error(error?.message || 'LMS_RELEASE_REQUIRED_CI_UNAVAILABLE');
    process.exitCode = 1;
  }
}
