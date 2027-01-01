import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { RELEASE_REPOSITORY, RELEASE_LOCK_TAG, isReleaseSha, readEnvironmentReleaseLock } from './release-coordination.mjs';

const releasePath = '.github/workflows/release-approved-google-web.yml';
const fullPortal = /^(?:marketing-acceptance|(?:admin|lms|store) \/ (?:acceptance|employer-acceptance)) \/ Full portal authenticated persistence and responsive design$/;
// These can change production. Require a materialized terminal record for
// each before interrupting an acceptance tail; an unknown job fails closed.
const mutators = [
  'schema / supabase-migrations',
  'marketing / Deploy and verify Marketing on Google',
  'admin / Deploy and verify Admin on Google',
  'lms / deploy / deploy (lms)',
  'store / Deploy and verify Store on Google',
  'holder-writer-rollback',
  'holder-receipt-protections',
];

function assertTailOnly(jobs) {
  if (!mutators.every(name => jobs.some(job => job.name === name && job.status === 'completed'))) {
    throw Error('RELEASE_RECOVERY_MUTATION_STATE_UNPROVEN');
  }
  if (jobs.some(job => job.status !== 'completed' && !fullPortal.test(job.name) &&
    job.name !== 'release-lock-release' && job.name !== 'independent-cutover')) {
    throw Error('RELEASE_RECOVERY_UNSAFE_ACTIVE_JOB');
  }
}

function sameLock(a, b) {
  return a && b && a.tagObjectSha === b.tagObjectSha && a.runId === b.runId &&
    a.creationAttempt === b.creationAttempt && a.sha === b.sha;
}

// The git protocol compares the old ref atomically against its expected OID.
// Unlike a REST DELETE, this cannot erase a newly acquired replacement lock.
function deleteExactTag(tagObjectSha) {
  const ref = 'refs/tags/' + RELEASE_LOCK_TAG;
  execFileSync('git', ['push', '--force-with-lease=' + ref + ':' + tagObjectSha,
    'origin', ':' + ref], { stdio: 'inherit', timeout: 30000 });
}

export async function recoverObsoleteRelease({
  token, runId, expectedSha, request = fetch, sleep = delay, deleteTag = deleteExactTag,
  normalPolls = 5, forcePolls = 18, pollMs = 5000, report = () => {},
} = {}) {
  if (!token?.trim() || !/^[1-9]\d{0,14}$/.test(String(runId ?? '')) || !isReleaseSha(expectedSha)) {
    throw Error('RELEASE_RECOVERY_EXACT_IDENTITY_REQUIRED');
  }
  runId = Number(runId);
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28' };
  async function api(path, method = 'GET') {
    const response = await request('https://api.github.com/repos/' + RELEASE_REPOSITORY + '/' + path, {
      method, headers, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (method === 'POST') {
      if (![202, 204, 409].includes(response.status)) throw Error('RELEASE_RECOVERY_CANCEL_HTTP_' + response.status);
      return response.status;
    }
    if (!response.ok) throw Error('RELEASE_RECOVERY_HTTP_' + response.status);
    return response.json();
  }
  const lock = await readEnvironmentReleaseLock({ token, request });
  if (!lock) return { status: 'already_unlocked', runId, deploymentVerified: false };
  if (lock.runId !== runId || lock.sha !== expectedSha) throw Error('RELEASE_RECOVERY_LOCK_OWNER_MISMATCH');
  const main = await api('git/ref/heads/main');
  const tip = main.object?.sha;
  if (!isReleaseSha(tip) || tip === lock.sha) throw Error('RELEASE_RECOVERY_NOT_SUPERSEDED');
  const comparison = await api('compare/' + lock.sha + '...' + tip);
  if (comparison.status !== 'ahead' || comparison.merge_base_commit?.sha !== lock.sha) {
    throw Error('RELEASE_RECOVERY_NOT_ANCESTOR_OF_MAIN');
  }
  async function snapshot() {
    const run = await api('actions/runs/' + runId);
    if (run.id !== runId || run.run_attempt !== lock.creationAttempt ||
        run.path !== releasePath || run.event !== 'workflow_dispatch' || run.head_branch !== 'main' ||
        run.head_repository?.full_name !== RELEASE_REPOSITORY) {
      throw Error('RELEASE_RECOVERY_RUN_IDENTITY_MISMATCH');
    }
    const summary = await api('actions/runs/' + runId + '/attempts/' + lock.creationAttempt + '/jobs?per_page=100');
    if (!Array.isArray(summary.jobs) || !summary.jobs.length || summary.total_count !== summary.jobs.length) {
      throw Error('RELEASE_RECOVERY_INCOMPLETE_JOB_INVENTORY');
    }
    const terminal = run.status === 'completed' && summary.jobs.every(job => job.status === 'completed');
    if (!terminal) assertTailOnly(summary.jobs);
    return { terminal, run, jobs: summary.jobs };
  }
  async function poll(count) {
    let state = await snapshot();
    for (let i = 0; !state.terminal && i < count; i++) {
      await sleep(pollMs);
      state = await snapshot();
    }
    return state;
  }
  let state = await snapshot();
  if (!state.terminal) {
    const normal = await api('actions/runs/' + runId + '/cancel', 'POST');
    report({ action: 'normal_cancel', runId, httpStatus: normal });
    state = await poll(normalPolls);
    if (!state.terminal) {
      // Check that the same lock and safe acceptance tail persist immediately
      // before escalating after ordinary cancellation did not terminate it.
      if (!sameLock(lock, await readEnvironmentReleaseLock({ token, request }))) {
        throw Error('RELEASE_RECOVERY_LOCK_CHANGED');
      }
      state = await snapshot();
      if (!state.terminal) {
        const forced = await api('actions/runs/' + runId + '/force-cancel', 'POST');
        report({ action: 'force_cancel', runId, httpStatus: forced });
        state = await poll(forcePolls);
      }
    }
  }
  if (!state.terminal) throw Error('RELEASE_RECOVERY_TERMINATION_UNCONFIRMED');
  const current = await readEnvironmentReleaseLock({ token, request });
  if (current && !sameLock(lock, current)) {
    return { status: 'terminated_new_owner_preserved', runId, conclusion: state.run.conclusion, deploymentVerified: false };
  }
  if (current) {
    try {
      await deleteTag(current.tagObjectSha);
    } catch (error) {
      const reread = await readEnvironmentReleaseLock({ token, request });
      if (sameLock(lock, reread)) throw error;
    }
  }
  const remaining = await readEnvironmentReleaseLock({ token, request });
  if (sameLock(lock, remaining)) throw Error('RELEASE_RECOVERY_LOCK_RELEASE_UNCONFIRMED');
  return { status: remaining ? 'terminated_new_owner_preserved' : 'terminated_unlocked',
    runId, conclusion: state.run.conclusion, completedJobs: state.jobs.length, deploymentVerified: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.env.GITHUB_REPOSITORY !== RELEASE_REPOSITORY ||
        process.env.GITHUB_REF !== 'refs/heads/main' ||
        process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch') throw Error('RELEASE_RECOVERY_MANUAL_MAIN_ONLY');
    const result = await recoverObsoleteRelease({ token: process.env.GH_TOKEN,
      runId: process.env.RECOVER_RUN_ID, expectedSha: process.env.RECOVER_LOCK_SHA,
      report: event => console.log(JSON.stringify(event)) });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
