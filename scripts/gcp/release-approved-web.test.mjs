import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseApprovedWeb as actualReleaseApprovedWeb, releaseCurrentWorkflow as actualReleaseCurrentWorkflow, resolveReleaseCredential, dispatchCompletedMainCI } from './release-approved-web.mjs';
import { readFileSync } from 'node:fs';
const sha = 'a'.repeat(40);
const releaseCurrentWorkflow = (env, request) => actualReleaseCurrentWorkflow(env, request, {verifyReader:async()=>({verified:true})});
const releaseApprovedWeb = options => actualReleaseApprovedWeb({verifyReader:async()=>({verified:true}),...options});
const ciEnv = { GITHUB_REPOSITORY: 'elevate-for-humanity/Elevate-lms', GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_run', GH_TOKEN: 'scoped-ci-token', GOOGLE_RELEASE_HOLD: 'false' };
const completedCI = { name: 'CI', path: '.github/workflows/ci.yml', event: 'push', conclusion: 'success', head_branch: 'main', head_sha: sha, head_repository: { full_name: ciEnv.GITHUB_REPOSITORY } };
test('every explicit course-image COPY input has an automatic source-change trigger', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/deploy-google-course-worker.yml', import.meta.url), 'utf8');
  const dockerfile = readFileSync(new URL('../../Dockerfile.ultimate-worker', import.meta.url), 'utf8');
  const push = workflow.split('  workflow_dispatch:')[0];
  const patterns = [...push.matchAll(/^\s+- '([^']+)'/gm)].map(m => m[1]);
  const matches = (pattern, path) => {
    const expression = pattern.split('**').map(part => part.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*');
    return new RegExp('^' + expression + '$').test(path);
  };
  // COPY --from=<stage> reads the prior build stage, not a repository path.
  // Exclude stage-to-stage transfers while checking every real context COPY.
  const inputs = [...dockerfile.matchAll(/^COPY (.+)$/gm)].flatMap(([, rest]) => {
    const tokens = rest.trim().split(/\s+/);
    const flags = tokens.filter(token => token.startsWith('--'));
    if (flags.some(flag => flag.startsWith('--from='))) return [];
    return tokens.filter(token => !token.startsWith('--')).slice(0, -1);
  });
  assert.ok(!inputs.some(path => path.startsWith('--') || path.startsWith('/')),
    'only build-context source paths belong in automatic trigger coverage');
  assert.ok(inputs.length > 10, 'inspect the actual worker source COPY instructions');
  const missing = inputs.filter(path => {
    // Directory inputs represent every file below that directory.
    const probe = path.split('/').at(-1).includes('.') ? path : path + '/__runtime_source__';
    return !patterns.some(pattern => matches(pattern, probe));
  });
  assert.deepEqual(missing, [], 'copied runtime inputs must not be silently excluded from deployment triggers');
});
function releaseJobFixture({acceptance=true, deploy=true}={}) {
  const names=['Deploy and verify Admin on Google', 'deploy / deploy (lms)',
    'Deploy and verify Marketing on Google', 'Deploy and verify Store on Google'];
  return [
    ...names.map(name => ({name,status:'completed',conclusion:deploy?'success':'skipped'})),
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
    if (path.endsWith('git/ref/heads/main')) return Response.json({ object: { sha: current } });
    if (path.endsWith('/runs')) {
      const workflow = path.split('/').at(-2);
      const service = (serviceRuns[workflow] ?? []).map((r, index) => ({id: r.id ?? 100 + index, ...r}));
      return Response.json({ workflow_runs: workflow === 'release-approved-google-web.yml' ? prior : service });
    }
    if (path.endsWith('/jobs')) return Response.json({jobs: releaseJobFixture()});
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
  assert.deepEqual(s.calls.filter(c => c.method === 'POST').map(c => c.body), [{ ref: 'main' }]);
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
test('only an active controller can deduplicate without examining downstream releases', async () => {
  for (const prior of [{ head_sha: sha, status: 'pending' }, { head_sha: sha, status: 'in_progress' }]) {
    const s = completionSetup({ prior: [prior] });
    assert.equal((await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: s.request })).status, 'already_requested');
    assert.ok(s.calls.every(c => c.method === 'GET'));
    assert.equal(s.calls.length, 2);
  }
});
test('completed controller requires all four releases to succeed or remain active before deduplicating', async () => {
  const names = ['deploy-admin.yml', 'deploy-google-lms-trigger.yml',
    'deploy-google-marketing-trigger.yml', 'deploy-google-store-runtime.yml'];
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
  assert.deepEqual(recovered.calls.filter(c => c.method === 'POST').map(c => c.body), [{ ref: 'main' }]);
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
function setup({ green = true, current = sha, active = false, succeeded = false, serviceConclusions = {}, readback = 'false' } = {}) {
  const calls = []; let holdReads = 0;
  const request = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, method: init.method, body: init.body && JSON.parse(init.body) });
    if (path.endsWith('git/ref/heads/main')) return Response.json({ object: { sha: current } });
    if (path.endsWith('ci.yml/runs')) return Response.json({ workflow_runs: [{ ...completedCI, id: 1, status: 'completed' }] });
    if (path.endsWith('/actions/runs/1/jobs')) return Response.json({ jobs: [{ name: 'CI Required Gate', status: 'completed', conclusion: green ? 'success' : 'failure' }] });
    if (path.endsWith('GOOGLE_RELEASE_HOLD')) {
      if (init.method === 'PATCH') return new Response(null, { status: 204 });
      holdReads++; return Response.json({ value: readback });
    }
    if (path.endsWith('/runs')) {
      const workflow = path.split('/').at(-2);
      const serviceConclusion = serviceConclusions[workflow];
      return Response.json({ workflow_runs: active
        ? [{ id: 401, head_sha: sha, status: 'in_progress' }]
        : serviceConclusion ? [{ id: 402, head_sha: sha, status: 'completed', conclusion: serviceConclusion }]
        : succeeded ? [{ id: 403, head_sha: sha, status: 'completed', conclusion: 'success' }] : [] });
    }
    if (path.endsWith('/jobs')) return Response.json({jobs:releaseJobFixture()});
    if (path.endsWith('/dispatches')) return new Response(null, { status: 204 });
    throw Error('Unexpected request');
  };
  return { calls, request };
}
test('reads an explicitly cleared hold and dispatches only the four web services', async () => {
  const s = setup(); const result = await releaseApprovedWeb({ sha, token: 'private-test-token', request: s.request });
  assert.equal(result.releaseHold, false); assert.equal(result.deploymentVerified, false);
  assert.equal(s.calls.filter(c => c.method === 'PATCH').length, 0);
  assert.equal(s.calls.filter(c => c.path.endsWith('/dispatches')).length, 4);
  assert.ok(!JSON.stringify(result).includes('private-test-token'));
});
test('failed CI and changed main prevent all mutations', async () => {
  for (const options of [{ green: false }, { current: 'b'.repeat(40) }]) {
    const s = setup(options); await assert.rejects(releaseApprovedWeb({ sha, token: 'test', request: s.request }));
    assert.ok(s.calls.every(c => c.method === 'GET'));
  }
});
test('owner release hold prevents deployment dispatch without mutation', async () => {
  const s = setup({ readback: 'true' }); await assert.rejects(releaseApprovedWeb({ sha, token: 'test', request: s.request }), /RELEASE_HOLD_NOT_CLEARED/);
  assert.equal(s.calls.filter(c => c.path.endsWith('/dispatches')).length, 0);
});
test('an existing active release is not dispatched again', async () => {
  const s = setup({ active: true }); const result = await releaseApprovedWeb({ sha, token: 'test', request: s.request });
  assert.ok(result.workflows.every(w => w.status === 'already_active'));
  assert.equal(s.calls.filter(c => c.path.endsWith('/dispatches')).length, 0);
});
test('a successful completed service is not redeployed while a failed service can retry', async () => {
  const succeeded = setup({ succeeded: true });
  const completed = await releaseApprovedWeb({ sha, token: 'test', request: succeeded.request });
  assert.ok(completed.workflows.every(w => w.status === 'already_succeeded'));
  assert.equal(succeeded.calls.filter(c => c.path.endsWith('/dispatches')).length, 0);
  const mixed = setup({ serviceConclusions: {
    'deploy-admin.yml': 'success',
    'deploy-google-lms-trigger.yml': 'success',
    'deploy-google-marketing-trigger.yml': 'failure',
    'deploy-google-store-runtime.yml': 'success',
  } });
  const retried = await releaseApprovedWeb({ sha, token: 'test', request: mixed.request });
  assert.deepEqual(retried.workflows.filter(w => w.status === 'dispatched').map(w => w.workflow),
    ['deploy-google-marketing-trigger.yml']);
  assert.equal(retried.workflows.filter(w => w.status === 'already_succeeded').length, 3);
  assert.equal(mixed.calls.filter(c => c.method === 'POST').length, 1);
});

const workflowEnv = { GITHUB_REPOSITORY: 'elevate-for-humanity/Elevate-lms', GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: sha, GH_TOKEN: 'scoped-job-token', GOOGLE_RELEASE_HOLD: 'false' };
test('trusted main dispatch uses only its scoped job token and never edits repository variables', async () => {
  const s = setup();
  const result = await releaseCurrentWorkflow(workflowEnv, async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer scoped-job-token');
    assert.ok(!url.includes('/variables/'));
    return s.request(url, init);
  });
  assert.equal(result.workflows.length, 4);
  assert.equal(s.calls.filter(c => c.path.endsWith('/dispatches')).length, 4);
  assert.ok(s.calls.every(c => c.method !== 'PATCH'));
});
test('a held, absent, or untrusted workflow cannot dispatch or seek another credential', async () => {
  for (const change of [{ GOOGLE_RELEASE_HOLD: 'true' }, { GOOGLE_RELEASE_HOLD: '' }, { GOOGLE_RELEASE_HOLD: undefined }, { GH_TOKEN: '' }, { GITHUB_REF: 'refs/heads/repair' }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REPOSITORY: 'other/repo' }]) {
    let calls = 0;
    await assert.rejects(releaseCurrentWorkflow({ ...workflowEnv, ...change }, async () => { calls++; throw Error('unexpected request'); }));
    assert.equal(calls, 0);
  }
});
test('workflow permission denial remains a failure without a runtime-token fallback', async () => {
  let calls = 0;
  await assert.rejects(releaseCurrentWorkflow({ ...workflowEnv, GITHUB_TOKEN: 'legacy-token' }, async () => { calls++; return new Response('{}', { status: 403 }); }), /HTTP_403/);
  assert.equal(calls, 1);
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

test('completed green validation-only workflows do not count as deployed and accepted', async () => {
  const jobs = releaseJobFixture({acceptance:false,deploy:false});
  const request = async (url, init) => {
    const path = new URL(url).pathname;
    if (path.endsWith('git/ref/heads/main')) return Response.json({object:{sha}});
    if (path.endsWith('ci.yml/runs')) return Response.json({workflow_runs:[{...completedCI,id:1,status:'completed'}]});
    if (path.endsWith('/jobs') && path.includes('/runs/1/')) return Response.json({jobs:[{name:'CI Required Gate',status:'completed',conclusion:'success'}]});
    if (path.endsWith('/jobs')) return Response.json({jobs});
    if (path.endsWith('/runs')) return Response.json({workflow_runs:[{id:403,head_sha:sha,status:'completed',conclusion:'success'}]});
    if (path.endsWith('/dispatches')) return new Response(null,{status:204});
    throw Error('unexpected release request');
  };
  const result=await releaseApprovedWeb({sha,token:'scoped-test',releaseHold:'false',request});
  assert.deepEqual(result.workflows.map(x=>x.status),Array(4).fill('dispatched'));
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

test('reader proof happens after Marketing dispatch and before any other service request',async()=>{
 const s=setup();let checked=false;
 await actualReleaseApprovedWeb({sha,token:'test',request:s.request,verifyReader:async({sha:expected})=>{
  assert.equal(expected,sha);const dispatches=s.calls.filter(c=>c.path.endsWith('/dispatches'));
  assert.equal(dispatches.length,1);assert.ok(dispatches[0].path.includes('deploy-google-marketing-trigger.yml'));checked=true;
 }});assert.equal(checked,true);
});
test('failed reader proof dispatches no writers even when their independent workflows previously failed',async()=>{
 const s=setup();await assert.rejects(actualReleaseApprovedWeb({sha,token:'test',request:s.request,verifyReader:async()=>{throw Error('MARKETING_READER_TIMEOUT')}}),/TIMEOUT/);
 assert.deepEqual(s.calls.filter(c=>c.path.endsWith('/dispatches')).map(c=>c.path.split('/').at(-2)),['deploy-google-marketing-trigger.yml']);
});

test('main advancement during pending reader proof releases controller without dispatching writers',async()=>{
 const {waitForMarketingReader}=await import('./require-marketing-reader.mjs');
 const s=setup();let moved=false,pauses=0,nativeReads=0;
 const request=async(url,init)=>new URL(url).pathname.endsWith('git/ref/heads/main')&&moved
  ? Response.json({object:{sha:'b'.repeat(40)}}):s.request(url,init);
 await assert.rejects(actualReleaseApprovedWeb({sha,token:'test',request,verifyReader:options=>waitForMarketingReader({...options,
  read:()=>{nativeReads++;moved=true;return {status:{traffic:[]}}},
 },{attempts:240,pause:async()=>{pauses++}})}),/RELEASE_MAIN_CHANGED/);
 assert.equal(nativeReads,1);assert.equal(pauses,0);
 assert.deepEqual(s.calls.filter(c=>c.path.endsWith('/dispatches')).map(c=>c.path.split('/').at(-2)),['deploy-google-marketing-trigger.yml']);
});

test('legacy release caller never clears a true or invalid owner hold', async () => {
  for (const readback of ['true', '', 'unknown']) {
    const s = setup({readback});
    await assert.rejects(releaseApprovedWeb({sha, token:'test', request:s.request}), /RELEASE_HOLD_NOT_CLEARED/);
    assert.ok(s.calls.every(c => c.method === 'GET'));
  }
});
