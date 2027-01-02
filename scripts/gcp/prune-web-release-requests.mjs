import { pathToFileURL } from 'node:url';

import {readApprovedReleaseClaim} from './claim-approved-release.mjs';
import {assertNativeWebBuild,readOriginalJobInventory} from './verified-service-release.mjs';

const nativeCaller='elevate-for-humanity/Elevate-lms/.github/workflows/release-approved-google-web.yml@refs/heads/main';
// Owner order (Elizabeth Greene, Dec 23, 2026): releases no longer require
// exact-commit CI success. verifyCI stays an injectable seam for tests.
const noCIRequired = async () => {};
export async function nativeWebGuard(env,{workflow,requireBuild=false,request=fetch,verifyCI=noCIRequired,readClaim=readApprovedReleaseClaim,api=releaseApi}={}){
 // The release claim is written for the PINNED commit: schema-admission
 // claims REQUESTED_SHA, and every child workflow carries that pin as
 // workflow-level RELEASE_PINNED_SHA. GITHUB_SHA in these jobs is the
 // main tip at controller dispatch, which the Dec 27 admission rule
 // deliberately allows to run ahead of the pin. Keying the claim lookup
 // on GITHUB_SHA therefore refused every pinned-behind-tip release with
 // WEB_NATIVE_ROLLOUT_NOT_OWNER (controller 52572340031: pin
 // 3877c17b5352, dispatch tip 8859a61330a, and the claim's owner was
 // the run itself) — the same identity error
 // require-reviewed-schema-release.mjs documents for controller
 // 52452177903. Judge the pinned identity, as the sibling gates do;
 // GITHUB_SHA remains the fallback for a caller that sets no pin.
 const sha=env.RELEASE_PINNED_SHA||env.REQUESTED_SHA||env.GITHUB_SHA,parentRunId=Number(env.GITHUB_RUN_ID),token=env.GH_TOKEN;
 if(env.GITHUB_WORKFLOW_REF!==nativeCaller||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||
    env.GITHUB_REPOSITORY!=='elevate-for-humanity/Elevate-lms'||env.GITHUB_REF!=='refs/heads/main'||
    !WEB_RELEASE_WORKFLOWS.includes(workflow)||!(/^[a-f0-9]{40}$/.test(sha||''))||
    !Number.isSafeInteger(parentRunId)||parentRunId<1||!token?.trim())throw Error('WEB_NATIVE_ROLLOUT_IDENTITY_REQUIRED');
 const claim=await readClaim({sha,token,request});
 if(claim?.runId!==parentRunId)throw Error('WEB_NATIVE_ROLLOUT_NOT_OWNER');
 // A separate newer parent cannot cut across this run; the shared controller
 // is serialized. A changed main still makes this older task ineligible.
 await verifyCI(env,{request,attempts:1});
 if(!requireBuild)return {sha,parentRunId,status:'owned_exact_main'};
 const inventory=await readOriginalJobInventory({api:(path)=>api(path,'GET',{token,request}),runId:parentRunId,prefix:`repos/${env.GITHUB_REPOSITORY}/actions/`});
 return assertNativeWebBuild({inventory,workflow,sha,parentRunId});
}

export const WEB_RELEASE_WORKFLOWS = [
  'deploy-admin.yml',
  'deploy-google-marketing-trigger.yml',
  'deploy-google-lms-trigger.yml',
  'deploy-google-store-runtime.yml',
];
const waiting = new Set(['queued', 'pending', 'requested', 'waiting', 'in_progress']);
const preparationJobs = new Set([
  'dispatch',
  'validate',
  'build',
  'build / image',
  'authoring-access',
]);
const eligible = (run) => run.event === 'workflow_dispatch' && run.head_branch === 'main';

export async function releaseApi(
  path,
  method = 'GET',
  { token = process.env.GH_TOKEN, request = fetch } = {},
) {
  if (!token) throw Error('RELEASE_API_AUTH_REQUIRED');
  if (
    !path.startsWith('repos/elevate-for-humanity/Elevate-lms/actions/') ||
    !['GET', 'POST'].includes(method)
  )
    throw Error('RELEASE_API_PATH_NOT_AUTHORIZED');
  const response = await request('https://api.github.com/' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Cache-Control': 'no-cache',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw Error('RELEASE_API_HTTP_' + response.status);
  if (response.status === 204 || (method === 'POST' && response.status === 202)) return {};
  return response.json();
}

async function readReleaseRequest({ api, repository, workflow, runId }) {
  const endpoint = `repos/${repository}/actions/workflows/${workflow}/runs`;
  const readRuns = async query => {
    const inventory = await api(endpoint + query);
    if (!Array.isArray(inventory.workflow_runs)) throw Error('RELEASE_INVENTORY_UNAVAILABLE');
    const runs = inventory.workflow_runs.filter(eligible);
    if (runs.some(r => !Number.isSafeInteger(r.id) || !Number.isSafeInteger(r.run_number)))
      throw Error('RELEASE_INVENTORY_INVALID');
    return runs;
  };
  // The dispatch, branch and unfiltered views can lag independently.
  // Preserve every observed newer eligible request before authorizing a build
  // or rollout. A direct run detail proves identity, not ordering.
  // Merge independent indexes because their filtered views can lag each other.
  const [filtered, recent, unfiltered] = await Promise.all([
    readRuns('?event=workflow_dispatch&branch=main&per_page=100'),
    readRuns('?branch=main&per_page=100'),
    readRuns('?per_page=100'),
  ]);
  const runs = [...new Map([...filtered, ...recent, ...unfiltered].map(run => [run.id, run])).values()];
  const current = runs.find(r => String(r.id) === String(runId));
  if (!current) throw Error('RELEASE_REQUEST_NOT_VISIBLE_IN_INVENTORY:' + runId);
  return { current, runs };
}

export async function assertLatestWebReleaseRequest({ api, repository, workflow, runId }) {
  if (
    repository !== 'elevate-for-humanity/Elevate-lms' ||
    !WEB_RELEASE_WORKFLOWS.includes(workflow)
  )
    throw Error('RELEASE_REPOSITORY_NOT_AUTHORIZED');
  const { current, runs } = await readReleaseRequest({ api, repository, workflow, runId });
  const newer = runs.find(r => r.run_number > current.run_number);
  if (newer) throw Error('SUPERSEDED_RELEASE_REQUEST:' + newer.id);
  return { workflow, runId: current.id, status: 'latest_requested_release' };
}

/** A web image that completed its trusted build/upload may finish rollout
 * while newer requests are still building. Never roll back a newer rollout.
 * The workflow separately verifies the immutable image digest and exact health.
 */
const testedRollouts = {
  'deploy-admin.yml': 'Admin',
  'deploy-google-store-runtime.yml': 'Store',
  'deploy-google-marketing-trigger.yml': 'Marketing',
};
// GitHub gives an unstarted dependent job a synthetic started_at when its run
// is cancelled. GitHub can round that synthetic start one second after completion.
// Require the complete no-runner, no-step receipt and only that observed clock
// skew; missing metadata or any positive execution duration still blocks rollback.
function cancelledBeforeExecution(job) {
  const start=Date.parse(job.started_at), end=Date.parse(job.completed_at);
  return job.status === 'completed' && job.conclusion === 'cancelled' &&
    Array.isArray(job.steps) && job.steps.length === 0 &&
    (job.runner_id === null || job.runner_id === 0) &&
    (job.runner_name === null || job.runner_name === '') &&
    typeof job.started_at === 'string' && typeof job.completed_at === 'string' &&
    Number.isFinite(start) && Number.isFinite(end) && end <= start && start - end <= 1000;
}
export async function assertTestedWebRollout({ api, repository, workflow, runId, commitSha }) {
  if (repository !== 'elevate-for-humanity/Elevate-lms' || !Object.hasOwn(testedRollouts, workflow))
    throw Error('RELEASE_REPOSITORY_NOT_AUTHORIZED');
  const label = testedRollouts[workflow],
    component = label.toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(commitSha || '')) throw Error('RELEASE_COMMIT_INVALID');
  const { current, runs } = await readReleaseRequest({ api, repository, workflow, runId });
  if (current.head_sha !== commitSha) throw Error('RELEASE_COMMIT_MISMATCH');
  const jobsFor = async (id) => {
    const result = await api(`repos/${repository}/actions/runs/${id}/jobs?filter=all&per_page=100`);
    if (
      !Array.isArray(result.jobs) ||
      !Number.isSafeInteger(result.total_count) ||
      result.total_count > 100
    )
      throw Error('RELEASE_JOB_INVENTORY_UNAVAILABLE');
    return result.jobs;
  };
  const jobs = await jobsFor(current.id);
  if (
    !jobs.some(
      (j) =>
        j.name === `Build and upload ${label} image` &&
        j.status === 'completed' &&
        j.conclusion === 'success',
    )
  )
    throw Error(component.toUpperCase() + '_TESTED_IMAGE_REQUIRED');
  for (const newer of runs.filter((r) => r.run_number > current.run_number)) {
    const newerJobs = await jobsFor(newer.id);
    if (
      newerJobs.some(
        (j) =>
          j.name === `Deploy and verify ${label} on Google` &&
          !cancelledBeforeExecution(j) &&
          (j.status === 'in_progress' ||
            (j.status === 'completed' && j.conclusion !== 'skipped') ||
            j.steps?.some((step) => step.status === 'in_progress' || step.status === 'completed')),
      )
    )
      throw Error('NEWER_' + component.toUpperCase() + '_ROLLOUT_STARTED');
  }
  return {
    workflow,
    runId: current.id,
    commitSha,
    status: 'tested_' + component + '_image_allowed',
  };
}

export async function assertTestedAdminRollout(input) {
  return assertTestedWebRollout({ ...input, workflow: 'deploy-admin.yml' });
}

/** Cancel only unstarted requests superseded by a newer request for the SAME app.
 * Never cancel an active build/deployment, course execution, or another branch. */
export async function pruneWebReleaseRequests({ api, repository, execute = false }) {
  if (repository !== 'elevate-for-humanity/Elevate-lms')
    throw Error('RELEASE_REPOSITORY_NOT_AUTHORIZED');
  const results = [];
  for (const workflow of WEB_RELEASE_WORKFLOWS) {
    const inventory = await api(
      `repos/${repository}/actions/workflows/${workflow}/runs?event=workflow_dispatch&branch=main&per_page=100`,
    );
    if (!Array.isArray(inventory.workflow_runs)) throw Error('RELEASE_INVENTORY_UNAVAILABLE');
    const runs = inventory.workflow_runs.filter(eligible);
    if (!runs.length) continue;
    if (runs.some((r) => !Number.isSafeInteger(r.id) || !Number.isSafeInteger(r.run_number)))
      throw Error('RELEASE_INVENTORY_INVALID');
    const latest = Math.max(...runs.map((r) => r.run_number));
    for (const run of runs.filter((r) => r.run_number < latest && waiting.has(r.status))) {
      const endpoint = `repos/${repository}/actions/runs/${run.id}`;
      const current = await api(endpoint);
      if (
        !eligible(current) ||
        current.id !== run.id ||
        current.run_number !== run.run_number ||
        !waiting.has(current.status)
      )
        continue;
      const jobs = await api(endpoint + '/jobs?filter=all&per_page=100');
      if (!Array.isArray(jobs.jobs) || jobs.total_count > 100)
        throw Error('RELEASE_JOB_INVENTORY_UNAVAILABLE');
      // A verified, uploaded image must reach deployment and acceptance even when main advances.
      // Otherwise continuous course commits can repeatedly discard a ready LMS release.
      if (
        jobs.jobs.some(
          (j) =>
            j.name === 'build / image' && j.status === 'completed' && j.conclusion === 'success',
        )
      )
        continue;
      // A started deployment must finish its own acceptance/rollback sequence.
      if (
        jobs.jobs.some(
          (j) =>
            j.status === 'in_progress' ||
            (!preparationJobs.has(j.name) &&
              ((j.status === 'completed' && j.conclusion !== 'skipped') ||
                j.steps?.some(
                  (step) => step.status === 'in_progress' || step.status === 'completed',
                ))),
        )
      )
        continue;
      const beforeCancel = await api(endpoint);
      if (!waiting.has(beforeCancel.status) || beforeCancel.id !== run.id) continue;
      if (execute) await api(endpoint + '/cancel', 'POST');
      results.push({
        workflow,
        runId: run.id,
        status: execute ? 'cancellation_requested' : 'superseded_unstarted',
      });
    }
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const api = (path, method = 'GET') => releaseApi(path, method);
  const repository = process.env.GITHUB_REPOSITORY;
  const nativeGuard = process.env.GITHUB_WORKFLOW_REF===nativeCaller &&
    process.argv.some(arg=>['--assert-latest','--assert-tested-admin-rollout','--assert-tested-web-rollout'].includes(arg));
  const result = nativeGuard ? await nativeWebGuard(process.env,{
    workflow:process.argv.includes('--assert-tested-admin-rollout')?'deploy-admin.yml':process.env.RELEASE_WORKFLOW,
    requireBuild:!process.argv.includes('--assert-latest'),
  }) : process.argv.includes('--assert-tested-web-rollout')
    ? await assertTestedWebRollout({
        api,
        repository,
        workflow: process.env.RELEASE_WORKFLOW,
        runId: process.env.GITHUB_RUN_ID,
        commitSha: process.env.REQUESTED_SHA || process.env.GITHUB_SHA,
      })
    : process.argv.includes('--assert-tested-admin-rollout')
      ? await assertTestedAdminRollout({
          api,
          repository,
          runId: process.env.GITHUB_RUN_ID,
          commitSha: process.env.REQUESTED_SHA || process.env.GITHUB_SHA,
        })
      : process.argv.includes('--assert-latest')
        ? await assertLatestWebReleaseRequest({
            api,
            repository,
            workflow: process.env.RELEASE_WORKFLOW,
            runId: process.env.GITHUB_RUN_ID,
          })
        : await pruneWebReleaseRequests({
            api,
            repository,
            execute: process.env.PRUNE_SUPERSEDED_RELEASES === 'true',
          });
  console.log(JSON.stringify(result));
}
