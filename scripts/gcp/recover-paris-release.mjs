import { pathToFileURL } from 'node:url';
import { inspectExactMainCI } from './require-exact-lms-ci.mjs';
import { readApprovedReleaseClaim } from './claim-approved-release.mjs';
import { readEnvironmentReleaseLock } from './release-coordination.mjs';

const repo = 'elevate-for-humanity/Elevate-lms';
const controller = 'release-approved-google-web.yml';

// Recover lost events only. A service rollout always belongs to the reviewed
// controller. Its claim survives a failed run and must never be replaced here.
export async function recover({env, request = fetch}) {
  const {GITHUB_SHA: sha, GH_TOKEN: token} = env;
  if (env.GITHUB_REPOSITORY !== repo || env.GITHUB_REF !== 'refs/heads/main' ||
      !['schedule','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) ||
      !/^[a-f0-9]{40}$/.test(sha ?? '') || !token?.trim()) throw Error('UNTRUSTED_RECOVERY');
  const result = status => ({status, sha, deploymentVerified: false});
  if (env.GOOGLE_RELEASE_HOLD !== 'false') return result('held');
  const opts = {sha, token, request};
  async function api(path, body) {
    const response = await request('https://api.github.com/repos/' + repo + '/' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: {Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28'},
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
    if (!response.ok) throw Error('RECOVERY_HTTP_' + response.status);
    if (!body) return response.json();
  }
  async function inventory(file, filters) {
    const data = await api('actions/workflows/' + file + '/runs?' + filters + '&per_page=100');
    if (!Array.isArray(data.workflow_runs) || data.total_count !== data.workflow_runs.length)
      throw Error('INCOMPLETE_RECOVERY_INVENTORY');
    return data.workflow_runs;
  }
  if ((await api('git/ref/heads/main')).object?.sha !== sha) return result('superseded');
  if (await readApprovedReleaseClaim(opts)) return result('owned');
  if (await readEnvironmentReleaseLock(opts)) return result('locked');
  const releases = await inventory(controller, 'event=workflow_dispatch&head_sha=' + sha);
  if (releases.length) return result('controller_exists');
  const gate = await inspectExactMainCI(opts);
  const missing = gate.reason === 'LMS_RELEASE_EXACT_MAIN_CI_MISSING';
  if (!missing && gate.status !== 'verified') return result('ci_pending');
  // Double-check the absence of a request, including malformed or newer runs.
  if (missing && (await inventory('ci.yml', 'branch=main&head_sha=' + sha)).length)
    return result('ci_exists');
  if ((await inventory(controller, 'event=workflow_dispatch&head_sha=' + sha)).length)
    return result('controller_exists');
  if (await readEnvironmentReleaseLock(opts)) return result('locked');
  if (await readApprovedReleaseClaim(opts)) return result('owned');
  const latest = await inspectExactMainCI(opts);
  if (latest.status !== gate.status || latest.runId !== gate.runId || latest.reason !== gate.reason)
    return result('ci_changed');
  const workflow = missing ? 'ci.yml' : controller;
  await api('actions/workflows/' + workflow + '/dispatches', {ref:'main', inputs:{requested_sha:sha}});
  return result(missing ? 'ci_requested' : 'release_requested');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await recover({env:process.env})));
