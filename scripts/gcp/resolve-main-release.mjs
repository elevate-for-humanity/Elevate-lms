import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const shaPattern = /^[a-f0-9]{40}$/;
export function resolveMainRelease({ ref, current, requested, latest }) {
  if (ref !== 'refs/heads/main') throw new Error('Production releases require main');
  if (
    ![current, latest].every((value) => shaPattern.test(value || '')) ||
    (requested && !shaPattern.test(requested))
  )
    throw new Error('Invalid release SHA');
  // A queued dispatch may start after main has advanced. Hand off once using
  // the observed main SHA; never build a mismatched or superseded revision.
  const ready = current === latest && (!requested || requested === current);
  return { ready, successor: ready ? null : latest };
}

export function hasPendingSuccessor(inventory, sha) {
  if (!Array.isArray(inventory?.workflow_runs)) throw new Error('Release inventory unavailable');
  return inventory.workflow_runs.some(
    (run) =>
      run.head_branch === 'main' &&
      run.event === 'workflow_dispatch' &&
      run.head_sha === sha &&
      ['queued', 'pending', 'waiting', 'requested', 'in_progress'].includes(run.status),
  );
}

export function run(env = process.env, execute = execFileSync) {
  const repository = env.GITHUB_REPOSITORY;
  const workflow = env.RELEASE_WORKFLOW;
  const controller = workflow === 'release-approved-google-web.yml';
  if (
    repository !== 'elevate-for-humanity/Elevate-lms' ||
    !controller && !['deploy-google-lms-trigger.yml', 'deploy-google-store-runtime.yml'].includes(workflow)
  ) {
    throw new Error('Unsupported release handoff');
  }
  const api = (args) =>
    execute('gh', ['api', ...args], { encoding: 'utf8', timeout: 20000 }).trim();
  const latest = api([`repos/${repository}/git/ref/heads/main`, '--jq', '.object.sha']);
  const result = resolveMainRelease({
    ref: env.GITHUB_REF,
    current: env.GITHUB_SHA,
    requested: env.REQUESTED_SHA,
    latest,
  });
  if (result.successor) {
    // The successor's exact-main CI owns its release request. A stale child
    // must never try to replace itself or nominate a new approved commit.
    console.log(`Superseded by main ${result.successor}; waiting for the existing CI release controller.`);
  }
  appendFileSync(env.GITHUB_OUTPUT, `ready=${result.ready}\n`);
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
