import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveReleaseCredential, dispatchCompletedMainCI, inspectOriginalPredeployCancellation } from './release-approved-web.mjs';
import { readFileSync } from 'node:fs';
import {markerWitnessFixture} from './release-marker-origin-fixture.mjs';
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
    'Deploy and verify Marketing on Google', 'Deploy and verify Store on Google','admission','authoring-access','build','deploy'];
  return [
    ...names.map(name => ({name,status:'completed',conclusion:deploy?'success':'skipped',steps:name==='deploy'?[{name:'Verify all five deployed worker image digests and runtime identities',status:'completed',conclusion:deploy?'success':'skipped'}]:undefined})),
    {name:'acceptance',status:'completed',conclusion:acceptance?'success':'skipped'},
  ];
}
function completionSetup({ current = sha, prior = [], serviceRuns = {}, deny = false, commits = null, ciBySha = null } = {}) {
  const calls = [];
  const ciBase = { event: 'push', name: 'CI', path: '.github/workflows/ci.yml', head_branch: 'main',
    head_repository: { full_name: ciEnv.GITHUB_REPOSITORY }, status: 'completed', conclusion: 'success', run_attempt: 1 };
  const ciMap = ciBySha ?? { [sha]: [{ ...ciBase, id: 907, head_sha: sha }] };
  const request = async (url, init) => {
    const parsed = new URL(url);
    const path = parsed.pathname;
    calls.push({ path, method: init.method, body: init.body && JSON.parse(init.body) });
    assert.equal(init.headers.Authorization, 'Bearer scoped-ci-token');
    if (deny) return new Response('{}', { status: 403 });
    if(path.includes('/git/ref/tags/efh-approved-release-claim-'))return new Response('{}',{status:404});
    if (path.endsWith('git/ref/heads/main')) return Response.json({ object: { sha: current } });
    if (path.endsWith('/commits')) return Response.json((commits ?? [current]).map(s => ({ sha: s })));
    if (path.includes('/actions/workflows/ci.yml/runs')) {
      return Response.json({ workflow_runs: ciMap[parsed.searchParams.get('head_sha')] ?? [] });
    }
    if (path.endsWith('/runs')) {
      const workflow = path.split('/').at(-2);
      const service = (serviceRuns[workflow] ?? []).map((r, index) => ({id: r.id ?? 100 + index, ...r}));
      return Response.json({ workflow_runs: workflow === 'release-approved-google-web.yml' ? prior : service });
    }
    if (path.endsWith('/jobs')) {
      const runId = Number(path.split('/').at(-2));
      if (runId === 907 || runId === 908) {
        return Response.json({ jobs: [{ name: 'CI Required Gate', status: 'completed', conclusion: 'success' }], total_count: 1 });
      }
      return Response.json({jobs: releaseJobFixture(),total_count:releaseJobFixture().length});
    }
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
test('PR, fork, wrong-workflow and non-main completions cannot make API calls', async () => {
  const changes = [{ event: 'pull_request' }, { head_branch: 'repair' }, { head_sha: 'bad' }, { name: 'Other' }, { path: '.github/workflows/other.yml' }, { head_repository: { full_name: 'attacker/fork' } }];
  for (const change of changes) {
    const s = completionSetup();
    assert.equal((await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: { ...completedCI, ...change } }, request: s.request })).status, 'ignored_untrusted_ci');
    assert.equal(s.calls.length, 0);
  }
  for (const change of [{ GITHUB_REPOSITORY: 'other/repo' }, { GITHUB_REF: 'refs/heads/repair' }, { GITHUB_EVENT_NAME: 'pull_request' }]) {
    const s = completionSetup();
    await dispatchCompletedMainCI({ env: { ...ciEnv, ...change }, event: { workflow_run: completedCI }, request: s.request });
    assert.equal(s.calls.length, 0);
  }
});
test('failed or skipped current-main CI completions never hand off an untested commit', async () => {
  const base = { id: 907, head_sha: sha, event: 'push', name: 'CI', path: '.github/workflows/ci.yml',
    head_branch: 'main', head_repository: { full_name: ciEnv.GITHUB_REPOSITORY }, status: 'completed', run_attempt: 1 };
  for (const conclusion of ['failure', 'skipped']) {
    const s = completionSetup({ ciBySha: { [sha]: [{ ...base, conclusion }] } });
    const result = await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: { ...completedCI, conclusion } }, request: s.request });
    assert.equal(result.status, 'ci_not_green');
    assert.equal(s.calls.filter(c => c.method === 'POST').length, 0);
  }
});
test('a set or missing release hold prevents completion dispatch without editing it', async () => {
  for (const hold of ['true', '', undefined]) {
    const s = completionSetup();
    assert.equal((await dispatchCompletedMainCI({ env: { ...ciEnv, GOOGLE_RELEASE_HOLD: hold }, event: { workflow_run: completedCI }, request: s.request })).status, 'held');
    assert.equal(s.calls.length, 0);
  }
});
test('a green CI completion behind an untested newer main dispatches its own tested commit', async () => {
  const s = completionSetup({ current: 'b'.repeat(40), commits: ['b'.repeat(40), sha] });
  const result = await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: s.request });
  assert.equal(result.status, 'requested');
  assert.deepEqual(s.calls.filter(c => c.method === 'POST').map(c => c.body), [{ ref: 'main', inputs: { requested_sha: sha } }]);
});
test('a green CI completion stands down when a newer main commit is already green', async () => {
  const newer = 'c'.repeat(40);
  const base = { event: 'push', name: 'CI', path: '.github/workflows/ci.yml', head_branch: 'main',
    head_repository: { full_name: ciEnv.GITHUB_REPOSITORY }, status: 'completed', conclusion: 'success', run_attempt: 1 };
  const s = completionSetup({
    current: newer, commits: [newer, sha],
    ciBySha: { [sha]: [{ ...base, id: 907, head_sha: sha }], [newer]: [{ ...base, id: 908, head_sha: newer }] },
  });
  const result = await dispatchCompletedMainCI({ env: ciEnv, event: { workflow_run: completedCI }, request: s.request });
  assert.equal(result.status, 'not_newest_green_candidate');
  assert.equal(result.candidate, newer);
  assert.equal(s.calls.filter(c => c.method === 'POST').length, 0);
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

// The workflow itself must admit a dispatched release, not only the JS
// handler: workflow-token merges need a real workflow_dispatch completion
// path. Admission (owner ruling, Dec 27, 2026): the pinned commit must be an
// ancestor of main and the checkout must match it; CI-green is enforced by
// the handoff/director before dispatch, never by comparing the pin to the
// live tip (the former exact-tip comparison starved every release).
test('web release workflow admits trusted dispatched releases pinned behind the tip', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml', import.meta.url), 'utf8');
  assert.match(workflow, /github\.event\.workflow_run\.event == 'push' \|\| github\.event\.workflow_run\.event == 'workflow_dispatch'/);
  assert.doesNotMatch(workflow, /requireExactLmsCI/);
  assert.doesNotMatch(workflow, /steps\.ci\.outputs\.ready/);
  assert.doesNotMatch(workflow, /event=push&per_page/);
  assert.match(workflow, /RELEASE_REVISION_MISMATCH/);
  assert.doesNotMatch(workflow, /requested_sha == github\.sha/);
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
 assert.match(recovery,/"\$\(git rev-parse HEAD\)" == "\$REQUESTED_SHA"/);
 assert.doesNotMatch(recovery,/"\$REQUESTED_SHA" == "\$GITHUB_SHA"/);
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
  assert.match(job,/requested_sha: .*inputs\.requested_sha/);
  assert.match(job,/controller_run_id: .*github\.run_id/);
  assert.match(child,/\n  workflow_call:/);
  assert.doesNotMatch(child,/\n  workflow_dispatch:/);
  assert.match(child,/run: node scripts\/gcp\/require-approved-web-child.mjs/);
 });
}
test('the Marketing reader must verify before native writer jobs can run',()=>{
 for(const writer of ['admin','lms','store']){
  const text=root.split('  '+writer+':\n')[1]?.split(/\n  [a-z][a-z-]*:/)[0];
  assert.match(text,/needs: \[schema-admission, schema, marketing-reader\]/);
 }
 assert.match(root,/marketing-reader:\n    needs: \[marketing\]/);
 assert.match(root,/Verify the original nested Marketing rollout completed at this commit/);
 // Immutable candidate (Block 1+4 fix, 2026-12-09): the reader verifies the
 // live revision against this release's PINNED sha only. The former
 // assertCurrentMain recheck failed already-deployed releases whenever a
 // merge landed mid-release; supersession now applies to the NEXT release.
 assert.match(root,/waitForMarketingReader\(\{sha:process.env.ACCEPTANCE_SHA\}\)/);
 assert.doesNotMatch(root,/assertCurrentMain/);
 assert.match(root,/release-coordination\.mjs claim-lock/);
 assert.match(root,/release-coordination\.mjs release-lock/);
});
test('stale dispatches fail admission before claiming a lock and cannot run lock cleanup',()=>{
 const admission=root.split('  schema-admission:\n')[1].split(/\n  [a-z][a-z-]*:/)[0];
 assert.match(admission,/RELEASE_REVISION_MISMATCH[\s\S]*exit 1[\s\S]*claim-approved-release\.mjs/);
 assert.match(admission,/compare\/\$REQUESTED_SHA\.\.\./);
 assert.match(admission,/rev-parse HEAD/);
 const cleanup=root.split('  release-lock-release:\n')[1];
 assert.match(cleanup,/if: .*always\(\).*github\.event_name == 'workflow_dispatch'.*github\.ref == 'refs\/heads\/main'/);
 assert.doesNotMatch(cleanup,/inputs\.requested_sha == github\.sha/);
 assert.match(cleanup,/release-coordination\.mjs release-lock/);
});
test('service submission is native even when resuming the original job after interruption',()=>{
 assert.doesNotMatch(impl,/actions\/workflows\/\$\{workflow\}\/dispatches/);
 assert.equal([...root.matchAll(/uses: \.\/\.github\/workflows\/deploy-(?:admin|google-(?:lms-trigger|marketing-trigger|store-runtime))\.yml/g)].length,4);
 assert.match(root,/needs\.schema-admission\.outputs\.owner == 'true'/);
 assert.doesNotMatch(root,/release-approved-web\.mjs$/m);
});

test('independent cutover runs once after all web tests and cannot race Studio rebinding',()=>{
 const stage=root.slice(root.indexOf('  independent-cutover:'));
 assert.match(stage,/needs: \[admin, marketing, marketing-acceptance, lms, store, release, studio-browser, studio-public-route, holder-receipt-protections\]/);
 assert.match(stage,/studio_required == 'true' && needs\.studio-browser\.result == 'success'/);
 assert.match(stage,/studio_required == 'false' && needs\.studio-browser\.result == 'skipped'/);
 assert.match(stage,/studio_required == 'true' && needs\.studio-browser\.result == 'success' && needs\.studio-public-route\.result == 'skipped'/);
 assert.match(stage,/studio_required == 'false' && needs\.studio-browser\.result == 'skipped' && needs\.studio-public-route\.result == 'success'/);
 assert.match(stage,/needs\.holder-receipt-protections\.result == 'success'/);
 assert.match(root,/holder-writer-rollback:\n    needs: \[lms, marketing, marketing-acceptance\]/);
 assert.match(root,/holder-receipt-protections:\n    needs: \[holder-writer-rollback\]/);
 assert.match(root,/holder_mou_phase: after-web/);
 for (const service of ['lms','marketing']) {
  assert.ok(root.includes('holder_mou_'+service+'_rollback_url: ${{ needs.holder-writer-rollback.outputs.'+service+' }}'));
 }
 assert.match(stage,/expected_component: all/);
 assert.match(stage,/expected_commit: .*inputs\.requested_sha/);
});

test('a claimed original run gets an explicit recovery disposition and no replacement dispatch',async()=>{
 const annotated='c'.repeat(40), id=104;
 const owner={id,head_sha:sha,head_branch:'main',event:'workflow_dispatch',
  path:'.github/workflows/release-approved-google-web.yml',head_repository:{full_name:ciEnv.GITHUB_REPOSITORY},
  run_attempt:2,status:'completed',conclusion:'failure'};
 const probe=async run=>{
  const calls=[];
  const witness=markerWitnessFixture({sha,tagObjectSha:annotated,runId:id,currentAttempt:2});
  const request=async(url,init)=>{
   calls.push(init.method);
   const path=new URL(url).pathname;
   if(path.endsWith('/git/ref/heads/main'))return Response.json({object:{sha}});
   const evidence=witness.request(url);if(evidence)return evidence;
   if(path.endsWith('/actions/runs/'+id))return Response.json(run);
   throw Error('Unexpected mutation or run query');
  };
  return {calls,result:dispatchCompletedMainCI({env:ciEnv,event:{workflow_run:completedCI},request})};
 };
 for(const [delta,status] of [[{},'original_controller_recovery_required'],[{status:'in_progress',conclusion:null},'original_controller_pending'],
  [{conclusion:'success'},'controller_completed_unverified']]){
  const {calls,result}=await probe({...owner,...delta});
  assert.equal((await result).status,status);
  assert.equal((await result).deploymentVerified,false);
  assert.ok(calls.every(method=>method==='GET'));
 }
 const invalid=await probe({...owner,path:'.github/workflows/unrelated.yml'});
 await assert.rejects(invalid.result,/RELEASE_CLAIMED_CONTROLLER_IDENTITY_UNVERIFIED/);
 assert.ok(invalid.calls.every(method=>method==='GET'));
});


test('a witnessed first cancellation can be classified without authorizing a new or repeat dispatch',()=>{
 const owner={id:104,head_sha:sha,run_attempt:1,status:'completed',conclusion:'cancelled'};
 const claim={sha,scope:'root',runId:104,creationAttempt:1,
  provenance:{creationAttempt:1,artifactId:87,providerDigest:'sha256:'+'e'.repeat(64)}};
 const job=(id,name,conclusion,overrides={})=>({id,name,conclusion,run_id:104,run_attempt:1,
  status:'completed',runner_id:null,steps:[],...overrides});
 const jobs=[job(1,'schema-admission','success'),job(2,'schema / Apply reviewed migrations','success'),
  job(3,'release','cancelled'),job(4,'marketing / Deploy and verify Marketing on Google','skipped'),
  job(5,'admin / Deploy and verify Admin on Google','cancelled')];
 const classify=(r=owner,c=claim,j=jobs,count=j.length)=>inspectOriginalPredeployCancellation({owner:r,claim:c,inventory:{jobs:j,total_count:count}});
 assert.equal(classify(),'ORIGINAL_CONTROLLER_PREDEPLOY_CANCELLATION_VERIFIED');
 assert.equal(classify({...owner,run_attempt:2}),'ORIGINAL_CONTROLLER_NOT_FIRST_CANCELLED_ATTEMPT');
 assert.equal(classify({...owner,conclusion:'failure'}),'ORIGINAL_CONTROLLER_NOT_FIRST_CANCELLED_ATTEMPT');
 assert.equal(classify(owner,{...claim,provenance:undefined}),'ORIGINAL_CONTROLLER_CREATION_UNVERIFIED');
 assert.equal(classify(owner,{...claim,scope:'admin-child'}),'ORIGINAL_CONTROLLER_CREATION_UNVERIFIED');
 assert.equal(classify(owner,claim,jobs,9),'ORIGINAL_CONTROLLER_JOB_INVENTORY_UNVERIFIED');
 assert.equal(classify(owner,claim,jobs.filter(x=>x.name!=='release')),'ORIGINAL_CONTROLLER_PREDEPLOY_BOUNDARY_UNVERIFIED');
 assert.equal(classify(owner,claim,[jobs[0],{...jobs[1],conclusion:'failure'},...jobs.slice(2)]),'ORIGINAL_CONTROLLER_SCHEMA_OUTCOME_UNCERTAIN');
 assert.equal(classify(owner,claim,[...jobs.slice(0,4),{...jobs[4],runner_id:65}]),'ORIGINAL_CONTROLLER_PRODUCTION_JOB_MAY_HAVE_STARTED');
 assert.equal(classify(owner,claim,[...jobs.slice(0,4),{...jobs[4],steps:[{conclusion:'success'}]}]),'ORIGINAL_CONTROLLER_PRODUCTION_JOB_MAY_HAVE_STARTED');
});


test('a cancelled original reports the usable recovery evidence only while current main and its owner remain unchanged',async()=>{
 const eventRun={...completedCI,id:907};
 const runId=104;
 const owner={id:runId,head_sha:sha,head_branch:'main',event:'workflow_dispatch',
  path:'.github/workflows/release-approved-google-web.yml',head_repository:{full_name:ciEnv.GITHUB_REPOSITORY},
  run_attempt:1,status:'completed',conclusion:'cancelled'};
 const job=(id,name,conclusion,values={})=>({id,name,conclusion,status:'completed',run_id:runId,run_attempt:1,
  runner_id:null,steps:[],...values});
 const jobs=[job(1,'schema-admission','success'),job(2,'release','cancelled'),
  job(3,'marketing / Deploy and verify Marketing on Google','skipped')];
 async function probe({ownerChanged=false,writerStarted=false,wrongCI=false}={}){
  const supplied=markerWitnessFixture({sha,tagObjectSha:'c'.repeat(40),runId,currentAttempt:1});
  const methods=[];
  let ownerReads=0;
  const request=async(url,init)=>{
   methods.push(init.method);
   const path=new URL(url).pathname;
   if(path.endsWith('/git/ref/heads/main'))return Response.json({object:{sha}});
   const evidence=supplied.request(url);if(evidence)return evidence;
   if(path.endsWith('/actions/runs/104'))return Response.json(ownerChanged&&++ownerReads>1?
    {...owner,run_attempt:2,status:'in_progress',conclusion:null}:owner);
   if(path.endsWith('/actions/runs/104/jobs'))return Response.json({total_count:3,jobs:writerStarted?
    [jobs[0],jobs[1],{...jobs[2],runner_id:45}]:jobs});
   if(path.endsWith('/actions/workflows/ci.yml/runs'))return Response.json({workflow_runs:[
    {...eventRun,id:wrongCI?908:907,status:'completed'},
   ]});
   if(/\/actions\/runs\/(?:907|908)\/jobs$/.test(path))return Response.json({jobs:[{
    name:'CI Required Gate',status:'completed',conclusion:'success',
   }]});
   throw Error('Unexpected path or mutation');
  };
  const result=await dispatchCompletedMainCI({env:ciEnv,event:{workflow_run:eventRun},request});
  assert.ok(methods.every(method=>method==='GET'));
  assert.equal(result.deploymentVerified,false);
  return result;
 }
 const ready=await probe();
 assert.equal(ready.status,'original_controller_predeploy_cancellation_verified');
 assert.equal(ready.recovery,'PROTECTED_RETRY_RESERVATION_REQUIRED');
 assert.equal(ready.controllerRunId,104);
 assert.equal((await probe({ownerChanged:true})).recovery,'ORIGINAL_CONTROLLER_CURRENT_MAIN_OR_OWNER_CHANGED');
 assert.equal((await probe({wrongCI:true})).recovery,'ORIGINAL_CONTROLLER_CURRENT_MAIN_OR_OWNER_CHANGED');
 assert.equal((await probe({writerStarted:true})).recovery,'ORIGINAL_CONTROLLER_PRODUCTION_JOB_MAY_HAVE_STARTED');
});
