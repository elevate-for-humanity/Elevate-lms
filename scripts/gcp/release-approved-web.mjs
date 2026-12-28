import {readApprovedReleaseClaim} from './claim-approved-release.mjs';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { inspectExactMainCI } from './require-exact-lms-ci.mjs';
import { findNewerGreenCandidate } from './release-candidate.mjs';
import {completedServiceReleaseVerified, readOriginalJobInventory} from './verified-service-release.mjs';
const repository = 'elevate-for-humanity/Elevate-lms';
const workflows = ['deploy-google-marketing-trigger.yml', 'deploy-admin.yml', 'deploy-google-lms-trigger.yml', 'deploy-google-store-runtime.yml'];

// Provider evidence can establish that an original cancellation occurred
// before service jobs started. It does not grant a second dispatch.
export function inspectOriginalPredeployCancellation({owner,claim,inventory}) {
  if (owner?.status!=='completed'||owner.conclusion!=='cancelled'||owner.run_attempt!==1)
    return 'ORIGINAL_CONTROLLER_NOT_FIRST_CANCELLED_ATTEMPT';
  if (claim?.scope!=='root'||claim.sha!==owner.head_sha||claim.runId!==owner.id||claim.creationAttempt!==1||
      claim.provenance?.creationAttempt!==1||!Number.isSafeInteger(claim.provenance?.artifactId)||
      claim.provenance.artifactId<1||!/^sha256:[a-f0-9]{64}$/.test(claim.provenance.providerDigest??''))
    return 'ORIGINAL_CONTROLLER_CREATION_UNVERIFIED';
  const jobs=inventory?.jobs;
  if(!Array.isArray(jobs)||inventory.total_count!==jobs.length||!jobs.length||
     new Set(jobs.map(job=>job.name)).size!==jobs.length||
     jobs.some(job=>typeof job.name!=='string'||!Number.isSafeInteger(job.id)||job.id<1||
       job.run_id!==owner.id||job.run_attempt!==1||job.status!=='completed'))
    return 'ORIGINAL_CONTROLLER_JOB_INVENTORY_UNVERIFIED';
  const admission=jobs.find(job=>job.name==='schema-admission');
  const predeploy=jobs.find(job=>job.name==='release');
  if(admission?.conclusion!=='success'||!predeploy||
     !['success','cancelled','skipped'].includes(predeploy.conclusion))
    return 'ORIGINAL_CONTROLLER_PREDEPLOY_BOUNDARY_UNVERIFIED';
  const neverRan=job=>['skipped','cancelled'].includes(job.conclusion)&&
    (job.runner_id===null||job.runner_id===0)&&
    Array.isArray(job.steps)&&job.steps.every(step=>step.conclusion==='skipped');
  for(const job of jobs) {
    if(job===admission||job===predeploy)continue;
    if(job.name==='release-lock-release'){
      // Lock cleanup only deletes the lock tag; it never deploys.
      if(['success','cancelled','skipped','failure'].includes(job.conclusion))continue;
      return 'ORIGINAL_CONTROLLER_PRODUCTION_JOB_MAY_HAVE_STARTED';
    }
    if(job.name.startsWith('schema / ')){
      if(job.conclusion==='success'||neverRan(job))continue;
      return 'ORIGINAL_CONTROLLER_SCHEMA_OUTCOME_UNCERTAIN';
    }
    if(!neverRan(job))return 'ORIGINAL_CONTROLLER_PRODUCTION_JOB_MAY_HAVE_STARTED';
  }
  return 'ORIGINAL_CONTROLLER_PREDEPLOY_CANCELLATION_VERIFIED';
}

// CI completion closes path-filter gaps without becoming a second deployer.
// Never consume a PR artifact or clear a release hold from workflow_run.
// Admission (owner ruling, Dec 27, 2026, reaffirmed 20:03 ET): the commit is
// handed off when its OWN exact-SHA CI is verified fully green (Required
// Gate included) and no NEWER main commit already holds a verified green CI.
// Main advancing past it no longer supersedes it — the former exact-tip
// checks here (and the Dec 23, 2026 "CI is informational only" order they
// replaced) starved every release whose CI completed after the next landing.
// The trust checks below (repo, ref, workflow, branch, head repo, SHA) remain.
export async function dispatchCompletedMainCI({ env, event, request = fetch }) {
  const run = event?.workflow_run;
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_EVENT_NAME !== 'workflow_run' || run?.name !== 'CI' ||
      run.path !== '.github/workflows/ci.yml' || !['push', 'workflow_dispatch'].includes(run.event) ||
      run.head_branch !== 'main' ||
      run.head_repository?.full_name !== repository || !/^[a-f0-9]{40}$/.test(run.head_sha || '')) {
    return { status: 'ignored_untrusted_ci', deploymentVerified: false };
  }
  if (env.GOOGLE_RELEASE_HOLD !== 'false') return { status: 'held', deploymentVerified: false };
  if (!env.GH_TOKEN?.trim()) throw Error('RELEASE_WORKFLOW_TOKEN_REQUIRED');
  async function api(path, method = 'GET', body) {
    const response = await request(`https://api.github.com/repos/${repository}/${path}`, {
      method, headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error(`RELEASE_GITHUB_HTTP_${response.status}`);
    return response.status === 204 ? null : response.json();
  }
  // The live tip is read for observability only; it no longer gates the
  // handoff (see the admission note above). The claim block below must stay
  // first: a claimed candidate's recovery disposition outranks admission.
  await api('git/ref/heads/main');
  const claim=await readApprovedReleaseClaim({sha:run.head_sha,token:env.GH_TOKEN,request});
  if(claim){
    const owner=await api('actions/runs/'+claim.runId);
    if(owner.id!==claim.runId||owner.head_sha!==run.head_sha||owner.head_branch!=='main'||
       owner.event!=='workflow_dispatch'||owner.path?.split('@')[0]!=='.github/workflows/release-approved-google-web.yml'||
       owner.head_repository?.full_name!==repository||!Number.isSafeInteger(owner.run_attempt)||owner.run_attempt<1)
      throw Error('RELEASE_CLAIMED_CONTROLLER_IDENTITY_UNVERIFIED');
    // For a witnessed first attempt, distinguish an interrupted predeploy
    // controller from a failure or possible partial rollout. The observation
    // remains read-only until a durable one-shot retry reservation exists.
    if(owner.status==='completed'&&owner.conclusion==='cancelled'&&owner.run_attempt===1&&claim.creationAttempt===1){
      const inventory=await readOriginalJobInventory({api,runId:owner.id});
      const recovery=inspectOriginalPredeployCancellation({owner,claim,inventory});
      if(recovery==='ORIGINAL_CONTROLLER_PREDEPLOY_CANCELLATION_VERIFIED'){
        const gate=await inspectExactMainCI({sha:run.head_sha,token:env.GH_TOKEN,request});
        const latest=await api('actions/runs/'+owner.id);
        if(gate.status==='verified'&&gate.runId===run.id&&latest.id===owner.id&&
           latest.head_sha===owner.head_sha&&latest.head_branch===owner.head_branch&&
           latest.head_repository?.full_name===repository&&latest.path===owner.path&&latest.event===owner.event&&
           latest.run_attempt===1&&latest.status==='completed'&&latest.conclusion==='cancelled'){
          return {status:'original_controller_predeploy_cancellation_verified',
            recovery:'PROTECTED_RETRY_RESERVATION_REQUIRED',commit:run.head_sha,controllerRunId:owner.id,
            controllerAttempt:1,deploymentVerified:false};
        }
      }
      return {status:'original_controller_recovery_required',
        recovery:recovery==='ORIGINAL_CONTROLLER_PREDEPLOY_CANCELLATION_VERIFIED'?
          'ORIGINAL_CONTROLLER_CURRENT_MAIN_OR_OWNER_CHANGED':recovery,
        commit:run.head_sha,controllerRunId:owner.id,controllerAttempt:owner.run_attempt,deploymentVerified:false};
    }
    const status=owner.status==='completed'
      ? (owner.conclusion==='success'?'controller_completed_unverified':'original_controller_recovery_required')
      : 'original_controller_pending';
    return {status,commit:run.head_sha,controllerRunId:claim.runId,controllerAttempt:owner.run_attempt,
      deploymentVerified:false};
  }
  const previous = await api(`actions/workflows/release-approved-google-web.yml/runs?head_sha=${run.head_sha}&event=workflow_dispatch&per_page=30`);
  const activeStates = ['queued', 'in_progress', 'waiting', 'requested', 'pending'];
  const priorRuns = previous.workflow_runs?.filter(r => r.head_sha === run.head_sha) ?? [];
  // Controller completion does NOT attest four service releases. The previous
  // Marketing controller completed green even though its image smoke failed,
  // and a later CI completion was incorrectly suppressed as already_requested.
  if (priorRuns.some(r => activeStates.includes(r.status))) {
    return { status: 'already_requested', commit: run.head_sha, deploymentVerified: false };
  }
  if (priorRuns.some(r => r.status === 'completed' && r.conclusion === 'success')) {
    const serviceStates = await Promise.all(workflows.map(async workflow => {
      const releases = await api(`actions/workflows/${workflow}/runs?head_sha=${run.head_sha}&event=workflow_dispatch&per_page=30`);
      for (const serviceRun of releases.workflow_runs ?? []) {
        if (serviceRun.head_sha !== run.head_sha) continue;
        if (activeStates.includes(serviceRun.status)) return true;
        if (await completedServiceReleaseVerified(serviceRun, workflow, api)) return true;
      }
      return false;
    }));
    if (serviceStates.every(Boolean)) {
      return { status: 'already_requested', commit: run.head_sha, deploymentVerified: false };
    }
  }
  // Admission gate (owner ruling, Dec 27, 2026): this commit is handed off
  // only when its own exact-SHA CI is verified fully green and no newer
  // main commit already holds a verified green CI. A newer green
  // candidate's own handoff (or the release director) owns that release;
  // standing down here keeps an older build from ever deploying over a
  // newer tested one (forward-only), while a merely newer UNTESTED tip
  // no longer blocks this commit's release.
  let own = null;
  try { own = await inspectExactMainCI({ sha: run.head_sha, token: env.GH_TOKEN, request }); } catch { own = null; }
  if (own?.status !== 'verified') {
    return { status: 'ci_not_green', commit: run.head_sha, deploymentVerified: false };
  }
  const newer = await findNewerGreenCandidate({ token: env.GH_TOKEN, request, sha: run.head_sha });
  if (newer) {
    return { status: 'not_newest_green_candidate', commit: run.head_sha, candidate: newer.sha, deploymentVerified: false };
  }
  // Environment lock (automatic path): never dispatch a second controller
  // while ANY controller dispatch is active, whatever candidate it pins.
  // The per-candidate checks above cannot see a competing release for a
  // different SHA; this one can. The workflow concurrency queue and the
  // durable environment lock (release-coordination.mjs) cover the manual
  // dispatch path.
  const controllerRuns = await api('actions/workflows/release-approved-google-web.yml/runs?per_page=30');
  const activeController = (controllerRuns.workflow_runs ?? []).find(r =>
    r.event === 'workflow_dispatch' && activeStates.includes(r.status));
  // An active controller pinned to THIS candidate already covers it. One
  // pinned to an older SHA will fail its exact-main check and must not
  // swallow this green candidate: dispatch anyway and let the workflow
  // concurrency queue serialize the two controllers.
  if (activeController && activeController.head_sha === run.head_sha) {
    return { status: 'already_active', commit: activeController.head_sha,
      controllerRunId: activeController.id, deploymentVerified: false };
  }
  await api('actions/workflows/release-approved-google-web.yml/dispatches', 'POST', { ref: 'main', inputs: { requested_sha: run.head_sha } });
  return { status: 'requested', commit: run.head_sha, deploymentVerified: false };
}

export async function resolveReleaseCredential(env, request = fetch) {
  const normalize = value => typeof value === 'string' ? value.trim().replace(/^(?:Bearer|token)\s+/i, '') : '';
  async function valid(token) {
    const response = await request(`https://api.github.com/repos/${repository}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return true;
    // Expiry is distinct from authorization denial. Never look for another
    // identity to work around a 403 or a repository-access denial.
    if (response.status === 401) return false;
    throw Error(`RELEASE_CREDENTIAL_CHECK_HTTP_${response.status}`);
  }
  const deployed = normalize(env.GITHUB_TOKEN);
  if (deployed && await valid(deployed)) return { token: deployed, source: 'google-runtime-config' };
  if (env.ELEVATE_RUNTIME_CONFIG_PROVIDER === 'google-secret-manager') throw Error('RELEASE_GOOGLE_CREDENTIAL_EXPIRED');
  // Legacy runtimes already authorize this exact canonical secret. Read only
  // that key; never enumerate secrets or export it from this trusted runner.
  if (env.NEXT_PUBLIC_SUPABASE_URL === 'https://cuxzzpsyufcewtmicszk.supabase.co' && env.SUPABASE_SERVICE_ROLE_KEY) {
    const response = await request(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/get_platform_secret`, {
      method: 'POST', headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: 'GITHUB_TOKEN' }), redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (response.ok) {
      const canonical = normalize(await response.json());
      if (canonical && canonical !== deployed && await valid(canonical)) return { token: canonical, source: 'canonical-platform' };
    }
  }
  throw Error('RELEASE_REPOSITORY_CREDENTIAL_UNAVAILABLE');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if(!process.argv.includes('--completed-ci'))throw Error('RELEASE_NATIVE_CONTROLLER_REQUIRED');
    const result = await dispatchCompletedMainCI({ env: process.env, event: JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH, 'utf8')) });
    console.log(JSON.stringify(result));
  }
  catch (error) { console.error(JSON.stringify({ error: /^RELEASE_[A-Z0-9_]+$/.test(error?.message || '') ? error.message : 'RELEASE_CONTROLLER_FAILED' })); process.exitCode = 1; }
}

