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

export async function requireExactLmsCI(
  env = process.env,
  { request = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
    attempts = 180, intervalMs = 20000 } = {},
) {
  const sha = validateLmsReleaseIdentity(env);
  const rerunAttempted = new Set();
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const state = await inspectExactMainCI({ sha, token: env.GH_TOKEN, request });
    if (state.status === 'verified') return state;
    // A cancelled exact-SHA CI is re-run once per run id: the re-run
    // keeps the same head SHA, so the release's evidence can still be
    // produced after CI's concurrency group discarded the queued run.
    if (state.reason === 'LMS_RELEASE_CI_CANCELLED' && state.cancelledRunId && !rerunAttempted.has(state.cancelledRunId)) {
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
