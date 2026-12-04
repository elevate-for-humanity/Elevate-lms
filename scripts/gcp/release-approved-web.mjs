import {readApprovedReleaseClaim} from './claim-approved-release.mjs';
import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { inspectExactMainCI } from './require-exact-lms-ci.mjs';
import {completedServiceReleaseVerified} from './verified-service-release.mjs';
const repository = 'elevate-for-humanity/Elevate-lms';
const workflows = ['deploy-google-marketing-trigger.yml', 'deploy-admin.yml', 'deploy-google-lms-trigger.yml', 'deploy-google-store-runtime.yml'];

// CI completion closes path-filter gaps without becoming a second deployer.
// Never consume a PR artifact or clear a release hold from workflow_run.
export async function dispatchCompletedMainCI({ env, event, request = fetch }) {
  const run = event?.workflow_run;
  if (env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_EVENT_NAME !== 'workflow_run' || run?.name !== 'CI' ||
      run.path !== '.github/workflows/ci.yml' || !['push', 'workflow_dispatch'].includes(run.event) ||
      run.conclusion !== 'success' || run.head_branch !== 'main' ||
      run.head_repository?.full_name !== repository || !/^[a-f0-9]{40}$/.test(run.head_sha || '')) {
    return { status: 'ignored_untrusted_or_unsuccessful_ci', deploymentVerified: false };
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
  const head = await api('git/ref/heads/main');
  if (head.object?.sha !== run.head_sha) return { status: 'superseded', deploymentVerified: false };
  const claim=await readApprovedReleaseClaim({sha:run.head_sha,token:env.GH_TOKEN,request});
  if(claim)return {status:'already_requested',commit:run.head_sha,controllerRunId:claim.runId,deploymentVerified:false};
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
  const current = await api('git/ref/heads/main');
  if (current.object?.sha !== run.head_sha) return { status: 'superseded', deploymentVerified: false };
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
