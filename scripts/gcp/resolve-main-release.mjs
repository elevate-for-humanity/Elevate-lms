import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const shaPattern = /^[a-f0-9]{40}$/;
export function resolveMainRelease({ ref, current, requested, latest }) {
  if (ref !== 'refs/heads/main') throw new Error('Production releases require main');
  if (
    !shaPattern.test(current || '') ||
    (requested && !shaPattern.test(requested)) ||
    (latest && !shaPattern.test(latest))
  )
    throw new Error('Invalid release SHA');
  // A service child dispatched by the release controller builds the
  // controller's pinned revision, so every service lands on the SAME
  // SHA (owner requirement, Dec 25, 2026). Main advancing after the
  // dispatch does NOT stand the child down: the newer head gets its
  // own release from its own CI handoff. The former rule — ready only
  // while this run's SHA was still the exact main head — starved the
  // LMS and store legs under continuous merge flow: their validate
  // step almost always ran after the next merge, so they skipped
  // while marketing and admin advanced, leaving services split across
  // SHAs. A dispatch naming a DIFFERENT revision than the checked-out
  // code is still not ready (genuine identity mismatch, not movement).
  if (requested && requested !== current) return { ready: false, successor: current };
  return { ready: true, successor: null };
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
  // The pinned checkout's identity: workflows that check out the requested
  // SHA (a release pinned behind the live tip) publish it as
  // RELEASE_PINNED_SHA; legacy tip-pinned runs fall back to GITHUB_SHA.
  const pinned = env.RELEASE_PINNED_SHA || env.GITHUB_SHA;
  const result = resolveMainRelease({
    ref: env.GITHUB_REF,
    current: pinned,
    requested: env.REQUESTED_SHA,
    latest,
  });
  if (result.successor) {
    // The dispatch named a different revision than this checkout; that
    // revision's own run owns its release. Never build a mismatched one.
    console.log(`Dispatch requested ${env.REQUESTED_SHA}; this checkout is ${pinned}. Standing down for the matching run.`);
  }
  appendFileSync(env.GITHUB_OUTPUT, `ready=${result.ready}\n`);
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
