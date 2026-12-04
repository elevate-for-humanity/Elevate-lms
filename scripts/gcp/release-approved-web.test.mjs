import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveReleaseCredential, dispatchCompletedMainCI } from './release-approved-web.mjs';
import { readFileSync } from 'node:fs';
const sha = 'a'.repeat(40);
const ciEnv = { GITHUB_REPOSITORY: 'elevate-for-humanity/Elevate-lms', GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_run', GH_TOKEN: 'scoped-ci-token', GOOGLE_RELEASE_HOLD: 'false' };
const completedCI = { name: 'CI', path: '.github/workflows/ci.yml', event: 'push', conclusion: 'success', head_branch: 'main', head_sha: sha, head_repository: { full_name: ciEnv.GITHUB_REPOSITORY } };
test('every course image input reaches the same unfiltered exact-main CI controller', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/deploy-google-course-worker.yml', import.meta.url), 'utf8');
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').split('permissions:')[0];
  const dockerfile = readFileSync(new URL('../../Dockerfile.ultimate-worker', import.meta.url), 'utf8');
  assert.ok([...dockerfile.matchAll(/^COPY (?!.*--from=).+$/gm)].length>10);
  assert.match(ci,/push:\n\s+branches: \[main/);
  assert.doesNotMatch(ci,/paths(?:-ignore)?:/);
  assert.doesNotMatch(workflow.split('permissions:')[0],/\n  push:/);
  assert.match(workflow,/REQUESTED_SHA: .*inputs.requested_sha/);
  assert.match(workflow,/node scripts\/gcp\/require-approved-course-release.mjs/);
});
function releaseJobFixture({acceptance=true, deploy=true}={}) {
  const names=['Deploy and verify Admin on Google', 'deploy / deploy (lms)',
    'Deploy and verify Marketing on Google', 'Deploy and verify Store on Google','admission','build','deploy','dispatch'];
  return [
    ...names.map(name => ({name,status:'completed',conclusion:deploy?'success':'skipped',steps:name==='deploy'?[{name:'Verify all five deployed worker image digests and runtime identities',status:'completed',conclusion:deploy?'success':'skipped'}]:undefined})),
    {name:'acceptance',status:'completed',conclusion:acceptance?'success':'skipped'},
  ];
}
function completionSetup({ current = sha, prior = [], serviceRuns = {}, deny = false } = {}) {
  const calls = [];
  const request = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, method: init.method, body: init.body && JSON.parse(init.body) });
    assert.equal(init.headers.Authorization, 'Bearer scoped-ci-token');
    if (deny) return new Response('{}', { status: 403 });
    if(path.includes('/git/ref/tags/efh-approved-release-claim-'))return new Response('{}',{status:404});
    if (path.endsWith('git/ref/heads/main')) return Response.json({ object: { sha: current } });
    if (path.endsWith('/runs')) {
      const workflow = path.split('/').at(-2);
      const service = (serviceRuns[workflow] ?? []).map((r, index) => ({id: r.id ?? 100 + index, ...r}));
      return Response.json({ workflow_runs: workflow === 'release-approved-google-web.yml' ? prior : service });
    }
    if (path.endsWith('/jobs')) return Response.json({jobs: releaseJobFixture(),total_count:releaseJobFixture().length});
    if (path.endsWith('/dispatches')) return new Response(null, { status: 204 });
    throw Error('Unexpected completion request');
  };
  return { calls, request };
}
test('every successful current-main CI can release changes outside service path filters', async () => {
  const workflow = readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_run:\n\s+workflows: \[CI\]\n\s+types: \[completed\]\n\s+branches: \[main\]/);
  assert.match(workflow, /run: node scripts\/gcp\/release-approved-web.mjs --completed-ci/);
  assert.match(workflow, /with: \{ ref: main, persist-credentials: false \}/);
  const s = completionSetup();
  const result = await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: s.request });
  assert.equal(result.status, 'requested');
  assert.equal(result.deploymentVerified, false);
  assert.deepEqual(s.calls.filter(c => c.method === 'POST').map(c => c.body), [{ ref: 'main', inputs: { requested_sha: sha } }]);
  assert.ok(s.calls.every(c => !c.path.includes('/variables/')));
});
test('PR, fork, failed, wrong-workflow and non-main completions cannot make API calls', async () => {
  const changes = [{ event: 'pull_request' }, { conclusion: 'failure' }, { conclusion: 'skipped' }, { head_branch: 'repair' }, { head_sha: 'bad' }, { name: 'Other' }, { path: '.github/workflows/other.yml' }, { head_repository: { full_name: 'attacker/fork' } }];
  for (const change of changes) {
    const s = completionSetup();
    assert.equal((await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: { ...completedCI, ...change } }, request: s.request })).status, 'ignored_untrusted_or_unsuccessful_ci');
    assert.equal(s.calls.length, 0);
  }
  for (const change of [{ GITHUB_REPOSITORY: 'other/repo' }, { GITHUB_REF: 'refs/heads/repair' }, { GITHUB_EVENT_NAME: 'pull_request' }]) {
    const s = completionSetup();
    await dispatchCompletedMainCI({ env: { ...ciEnv, ...change }, event: { workflow_run: completedCI }, request: s.request });
    assert.equal(s.calls.length, 0);
  }
});
test('a set or missing release hold prevents completion dispatch without editing it', async () => {
  for (const hold of ['true', '', undefined]) {
    const s = completionSetup();
    assert.equal((await dispatchCompletedMainCI({ env: { ...ciEnv, GOOGLE_RELEASE_HOLD: hold }, event: { workflow_run: completedCI }, request: s.request })).status, 'held');
    assert.equal(s.calls.length, 0);
  }
});
test('a superseded CI completion does not dispatch a newer untested main', async () => {
  const s = completionSetup({ current: 'b'.repeat(40) });
  assert.equal((await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: s.request })).status, 'superseded');
  assert.equal(s.calls.length, 1);
});
test('only an admitted or active controller can deduplicate without examining downstream releases', async () => {
  for (const prior of [{ head_sha: sha, status: 'pending' }, { head_sha: sha, status: 'in_progress' }]) {
    const s = completionSetup({ prior: [prior] });
    assert.equal((await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: s.request })).status, 'already_requested');
    assert.ok(s.calls.every(c => c.method === 'GET'));
    assert.equal(s.calls.length, 3);
    assert.ok(s.calls.some(c=>c.path.includes('/git/ref/tags/efh-approved-release-claim-')));
  }
});
test('completed controller requires all four web releases to succeed or remain active before deduplicating', async () => {
  const names = ['deploy-admin.yml', 'deploy-google-lms-trigger.yml',
    'deploy-google-marketing-trigger.yml', 'deploy-google-store-runtime.yml','deploy-google-course-worker.yml'];
  const controller = [{ head_sha: sha, status: 'completed', conclusion: 'success' }];
  const serviceRuns = Object.fromEntries(names.map(name => [name, [{ head_sha: sha, status: 'completed', conclusion: 'success' }]]));
  const healthy = completionSetup({ prior: controller, serviceRuns });
  assert.equal((await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: healthy.request })).status, 'already_requested');
  assert.equal(healthy.calls.filter(c => c.method === 'POST').length, 0);
  const recovered = completionSetup({ prior: controller, serviceRuns: {
    ...serviceRuns,
    'deploy-google-marketing-trigger.yml': [{ head_sha: sha, status: 'completed', conclusion: 'failure' }],
  } });
  assert.equal((await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: recovered.request })).status, 'requested');
  assert.deepEqual(recovered.calls.filter(c => c.method === 'POST').map(c => c.body), [{ ref: 'main', inputs: { requested_sha: sha } }]);
  const wrongSha = completionSetup({ prior: controller, serviceRuns: {
    ...serviceRuns, 'deploy-google-marketing-trigger.yml': [{ head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'success' }],
  } });
  assert.equal((await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: wrongSha.request })).status, 'requested');
});
test('a failed handoff can retry, but authorization denial cannot seek another identity', async () => {
  const s = completionSetup({ prior: [{ head_sha: sha, status: 'completed', conclusion: 'failure' }] });
  assert.equal((await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: s.request })).status, 'requested');
  const denied = completionSetup({ deny: true });
  await assert.rejects(dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: denied.request }), /HTTP_403/);
  assert.equal(denied.calls.length, 1);
});
const legacyEnv = { GITHUB_TOKEN: 'expired-token', NEXT_PUBLIC_SUPABASE_URL: 'https://cuxzzpsyufcewtmicszk.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'private-database-key' };
test('an expired legacy copy can use the existing canonical credential', async () => {
  const calls = [];
  const credential = await resolveReleaseCredential(legacyEnv, async (url, init) => {
    calls.push({url,method:init.method});
    if (url.includes('/rpc/')) return Response.json('current-canonical-token');
    return new Response('{}', { status: init.headers.Authorization === 'Bearer expired-token' ? 401 : 200 });
  });
  assert.equal(credential.source, 'canonical-platform');
  assert.equal(calls.filter(c=>c.method==='POST').length, 1);
  assert.ok(calls.every(c=>!c.url.includes('/variables/')&&!c.url.includes('/dispatches')));
});
test('permission denial never triggers a different credential lookup', async () => {
  let calls=0;
  await assert.rejects(resolveReleaseCredential(legacyEnv, async()=>{calls++;return new Response('{}',{status:403});}), /CHECK_HTTP_403/);
  assert.equal(calls,1);
});
test('Google-only authority never falls back to the legacy secret store', async () => {
  let calls=0;
  await assert.rejects(resolveReleaseCredential({...legacyEnv,ELEVATE_RUNTIME_CONFIG_PROVIDER:'google-secret-manager'},async()=>{calls++;return new Response('{}',{status:401});}), /GOOGLE_CREDENTIAL_EXPIRED/);
  assert.equal(calls,1);
});

test('full CI workflow_dispatch completion uses the existing trusted main release controller', async () => {
  const s = completionSetup();
  const r = await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: { ...completedCI, event: 'workflow_dispatch' } }, request: s.request });
  assert.equal(r.status, 'requested');
  assert.equal(s.calls.filter(c => c.method === 'POST').length, 1);
});

// The workflow itself must admit dispatched exact-main CI, not only the JS
// handler: workflow-token merges need a real workflow_dispatch completion path.
test('web release workflow accepts trusted dispatched CI and checks latest exact-main required gate', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml', import.meta.url), 'utf8');
  assert.match(workflow, /github\.event\.workflow_run\.event == 'push' \|\| github\.event\.workflow_run\.event == 'workflow_dispatch'/);
  assert.match(workflow, /await requireExactLmsCI\(process\.env, \{ attempts: 90, intervalMs: 10000 \}\)/);
  assert.doesNotMatch(workflow, /event=push&per_page/);
  assert.match(workflow, /if: steps\.ci\.outputs\.ready == 'true'/);
});

test('LMS release deduplication requires the named reusable rollout and acceptance handoff jobs', async () => {
  const { completedServiceReleaseVerified } = await import('./verified-service-release.mjs');
  const run = { id: 42, status: 'completed', conclusion: 'success' };
  const jobs = ['deploy / deploy (lms)', 'acceptance'].map(name => ({ name, status: 'completed', conclusion: 'success' }));
  const verify = (rows, total_count = rows.length) => completedServiceReleaseVerified(run, 'deploy-google-lms-trigger.yml', async path => {
    assert.equal(path, 'actions/runs/42/jobs?per_page=100');
    return { jobs: rows, total_count };
  });
  assert.equal(await verify(jobs), true);
  assert.equal(await verify([{ ...jobs[0], name: 'deploy' }, jobs[1]]), false);
  assert.equal(await verify([jobs[0], { ...jobs[1], conclusion: 'skipped' }]), false);
  assert.equal(await verify(jobs, 3), false);
});

test('regional worker writes belong to the worker release, not a second push or completion listener',()=>{
 const workflow = filename => readFileSync(new URL('../../.github/workflows/'+filename,import.meta.url),'utf8');
 const worker=workflow('deploy-google-course-worker.yml');
 const recovery=workflow('sync-course-worker-regions.yml');
 assert.match(worker,/run: node scripts\/gcp\/sync-course-worker-regions.mjs/);
 assert.doesNotMatch(recovery,/\n  (?:workflow_run|push):|run: node scripts\/gcp\/sync-course-worker-regions.mjs/);
 assert.match(recovery,/node scripts\/gcp\/require-reviewed-schema-release.mjs/);
 assert.match(recovery,/REQUESTED_SHA.*GITHUB_SHA/);
});


const root = readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml',import.meta.url),'utf8');
const impl=readFileSync(new URL('./release-approved-web.mjs',import.meta.url),'utf8');
const componentWorkflows={admin:'deploy-admin.yml',lms:'deploy-google-lms-trigger.yml',
 marketing:'deploy-google-marketing-trigger.yml',store:'deploy-google-store-runtime.yml'};
for(const [component,workflow] of Object.entries(componentWorkflows)){
 test(`${component} is a native child of the existing exact-source controller`,()=>{
  const child=readFileSync(new URL('../../.github/workflows/'+workflow,import.meta.url),'utf8');
  const job=root.split('  '+component+':\n')[1]?.split(/\n  [a-z][a-z-]*:/)[0];
  assert.ok(job);
  assert.ok(job.includes('uses: ./.github/workflows/'+workflow));
  assert.match(job,/requested_sha: .*github\.sha/);
  assert.match(job,/controller_run_id: .*github\.run_id/);
  assert.match(child,/\n  workflow_call:/);
  assert.doesNotMatch(child,/\n  workflow_dispatch:/);
  assert.match(child,/run: node scripts\/gcp\/require-approved-web-child.mjs/);
 });
}
test('the Marketing reader must verify before native writer jobs can run',()=>{
 for(const writer of ['admin','lms','store']){
  const text=root.split('  '+writer+':\n')[1]?.split(/\n  [a-z][a-z-]*:/)[0];
  assert.match(text,/needs: \[schema, marketing-reader\]/);
 }
 assert.match(root,/marketing-reader:\n    needs: \[marketing\]/);
 assert.match(root,/Verify the original nested Marketing rollout completed at this commit/);
 assert.match(root,/waitForMarketingReader\(\{sha:process.env.GITHUB_SHA,assertCurrentMain\}\)/);
});
test('service submission is native even when resuming the original job after interruption',()=>{
 assert.doesNotMatch(impl,/actions\/workflows\/\$\{workflow\}\/dispatches/);
 assert.equal([...root.matchAll(/uses: \.\/\.github\/workflows\/deploy-(?:admin|google-(?:lms-trigger|marketing-trigger|store-runtime))\.yml/g)].length,4);
 assert.match(root,/needs\.schema-admission\.outputs\.owner == 'true'/);
 assert.doesNotMatch(root,/release-approved-web\.mjs$/m);
});

test('independent cutover runs once after all web tests and cannot race Studio rebinding',()=>{
 const stage=root.slice(root.indexOf('  independent-cutover:'));
 assert.match(stage,/needs: \[admin, marketing, marketing-acceptance, lms, store, release, studio-browser\]/);
 assert.match(stage,/studio_required == 'true' && needs\.studio-browser\.result == 'success'/);
 assert.match(stage,/studio_required == 'false' && needs\.studio-browser\.result == 'skipped'/);
 assert.match(stage,/expected_component: all/);
 assert.match(stage,/expected_commit: .*github\.sha/);
});
