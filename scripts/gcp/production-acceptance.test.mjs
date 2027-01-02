import test from 'node:test';
import {markerWitnessFixture} from './release-marker-origin-fixture.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {dispatchAcceptance,verifyAcceptance,inspectNativeAcceptanceDeployment} from './production-acceptance.mjs';
const env={GITHUB_REPOSITORY:'elevate-for-humanity/Elevate-lms',ACCEPTANCE_COMPONENT:'admin',ACCEPTANCE_SHA:'a'.repeat(40),ACCEPTANCE_RUN_ID:'123',GH_TOKEN:'private-token'};
const health={service:'admin',commit:env.ACCEPTANCE_SHA,ready:true,healthy:true,dependencies:{supabase:{ok:true}},revision:'verified-revision'};
const source={id:123,head_sha:env.ACCEPTANCE_SHA,head_branch:'main',event:'workflow_dispatch',path:'.github/workflows/deploy-admin.yml',status:'completed',conclusion:'success'};
function fixture({live=health,run=source,status=204}={}) {
 const calls=[];
 const request=async(url,options)=>{calls.push({url,options});return url.includes('/git/ref/tags/')?new Response(null,{status:404}):url.includes('/api/health')?Response.json(live):url.endsWith('/runs/123')?Response.json(run):new Response(null,{status});};
 return {calls,request};
}
test('only a healthy exact live revision can explicitly dispatch E2E and non-delivering voice acceptance',async()=>{
 const f=fixture(),result=await dispatchAcceptance(env,f.request);
 assert.equal(result.acceptanceDispatched,true);assert.equal(result.acceptancePassed,false);
 assert.equal(f.calls.length,4);
 assert.deepEqual(JSON.parse(f.calls[2].options.body).inputs,{component:'admin',deployed_sha:env.ACCEPTANCE_SHA,deployment_run_id:'123'});
 assert.equal(JSON.stringify(result).includes('private-token'),false);
});
test('stale or unhealthy live services cannot start acceptance',async()=>{
 for(const [live,expected] of [
  [{...health,commit:'b'.repeat(40)},{status:200,service:'admin',expectedCommit:env.ACCEPTANCE_SHA,returnedCommit:'b'.repeat(40),ready:true,healthy:true,supabaseOk:true}],
  [{...health,ready:false},{status:200,service:'admin',expectedCommit:env.ACCEPTANCE_SHA,returnedCommit:env.ACCEPTANCE_SHA,ready:false,healthy:true,supabaseOk:true}],
  [{...health,dependencies:{}},{status:200,service:'admin',expectedCommit:env.ACCEPTANCE_SHA,returnedCommit:env.ACCEPTANCE_SHA,ready:true,healthy:true,supabaseOk:null}],
 ]) {
  const f=fixture({live});const delays=[];
  await assert.rejects(dispatchAcceptance(env,f.request,async(ms)=>{delays.push(ms);}),error=>{
   assert.match(error.message,/ACCEPTANCE_LIVE_REVISION_MISMATCH /);
   assert.ok(error.message.includes(JSON.stringify(expected)),`diagnostics must name the mismatch: ${error.message}`);
   assert.deepEqual(error.diagnostics,expected);
   return true;
  });
  // A stale or unhealthy revision is retried across the ~60s window before the gate fails.
  assert.equal(f.calls.filter(c=>c.url.includes('/api/health')).length,3);
  assert.deepEqual(delays,[20000,20000]);
 }
});
test('live health retries HTTP 503 and a stale revision that catches up instead of failing a good release',async()=>{
 const f=fixture();let healthCalls=0;const delays=[];
 const result=await dispatchAcceptance(env,async(url,options)=>{
  if(url.includes('/api/health')){healthCalls++;if(healthCalls===1)return new Response(null,{status:503});}
  return f.request(url,options);
 },async(ms)=>{delays.push(ms);});
 assert.equal(result.acceptanceDispatched,true);
 assert.equal(healthCalls,2);
 assert.deepEqual(delays,[20000]);
 const g=fixture();let staleCalls=0;const staleDelays=[];
 const staleResult=await dispatchAcceptance(env,async(url,options)=>{
  if(url.includes('/api/health')){staleCalls++;return Response.json(staleCalls===1?{...health,commit:'b'.repeat(40)}:health);}
  return g.request(url,options);
 },async(ms)=>{staleDelays.push(ms);});
 assert.equal(staleResult.acceptanceDispatched,true);
 assert.equal(staleCalls,2);
 assert.deepEqual(staleDelays,[20000]);
});
test('persistent HTTP 503 exhausts live retries with status diagnostics and never dispatches',async()=>{
 const f=fixture();let healthCalls=0;const delays=[];
 await assert.rejects(dispatchAcceptance(env,async(url,options)=>{
  if(url.includes('/api/health')){healthCalls++;return new Response(null,{status:503});}
  return f.request(url,options);
 },async(ms)=>{delays.push(ms);}),error=>{
  assert.match(error.message,/ACCEPTANCE_LIVE_REVISION_MISMATCH /);
  assert.ok(error.message.includes('"status":503'),`diagnostics must carry the HTTP status: ${error.message}`);
  assert.equal(error.diagnostics.status,503);
  assert.equal(error.diagnostics.returnedCommit,null);
  assert.equal(error.diagnostics.supabaseOk,null);
  return true;
 });
 assert.equal(healthCalls,3);
 assert.deepEqual(delays,[20000,20000]);
 assert.equal(f.calls.filter(c=>c.options.method==='POST').length,0);
});
test('receivers reject push dispatchers, wrong branches, unrelated workflows and failed releases',async()=>{
 for(const run of [{...source,event:'push'},{...source,head_branch:'other'},{...source,path:'.github/workflows/ci.yml'},{...source,conclusion:'failure'}]) {
  const f=fixture({run});await assert.rejects(verifyAcceptance(env,f.request),/ACCEPTANCE_DEPLOYMENT_/);
 }
});
test('receiver waits for the dispatching source run to finish then verifies the live revision',async()=>{
 let reads=0,waits=0;const f=fixture();
 const result=await verifyAcceptance(env,async(url,options)=>url.endsWith('/runs/123')&&reads++===0?Response.json({...source,status:'in_progress',conclusion:null}):f.request(url,options),async()=>{waits++;});
 assert.equal(waits,1);assert.equal(result.sourceVerified,true);
});
test('missing or untrusted identity never makes an API call and permission failures are not bypassed',async()=>{
 const f=fixture({status:403});
 await assert.rejects(dispatchAcceptance({...env,GITHUB_REPOSITORY:'other/repo'},f.request),/IDENTITY_REQUIRED/);assert.equal(f.calls.length,0);
 await assert.rejects(dispatchAcceptance(env,f.request),/GITHUB_HTTP_403/);assert.equal(f.calls.length,3);
});
test('transient health transport failures recover before a single acceptance dispatch',async()=>{
 const f=fixture();let attempts=0;
 const result=await dispatchAcceptance(env,async(url,options)=>{
  if(url.includes('/api/health') && attempts++<2)throw new DOMException('sensitive URL detail','TimeoutError');
  return f.request(url,options);
 });
 assert.equal(attempts,3);assert.equal(result.acceptanceDispatched,true);
 assert.equal(f.calls.filter(c=>c.options.method==='POST').length,2);
});
test('exhausted health failures have sanitized stage evidence and never dispatch',async()=>{
 let attempts=0;
 await assert.rejects(dispatchAcceptance(env,async(url)=>{if(url.includes('/git/ref/tags/'))return new Response(null,{status:404});attempts++;throw new TypeError('private-token');}),/^Error: ACCEPTANCE_HEALTH_TRANSPORT_FAILED$/);
 assert.equal(attempts,3);
});
test('ambiguous dispatch failures are never retried',async()=>{
 const f=fixture();let posts=0;
 await assert.rejects(dispatchAcceptance(env,async(url,options)=>{
  if(options.method==='POST'){posts++;throw new DOMException('private-token','TimeoutError');}
  return f.request(url,options);
 }),/^Error: ACCEPTANCE_DISPATCH_TRANSPORT_FAILED$/);
 assert.equal(posts,1);
});
test('Store hands exact deployed source and run to validation-only payment acceptance',async()=>{
 const f=fixture({live:{...health,service:'store'}});
 const result=await dispatchAcceptance({...env,ACCEPTANCE_COMPONENT:'store'},f.request);
 const payment=f.calls.find(c=>c.url.endsWith('/migrate-store-paypal-config.yml/dispatches'));
 assert.ok(payment);
 assert.deepEqual(JSON.parse(payment.options.body),{ref:'main',inputs:{apply:'false',routing:'validate',store_sha:env.ACCEPTANCE_SHA,deployment_run_id:'123'}});
 assert.equal(result.acceptancePassed,false);
 assert.equal(f.calls.filter(c=>c.options.method==='POST').length,2);
});

test('LMS explicitly dispatches Host Shop QA with the exact source release identity',async()=>{
 const f=fixture({live:{...health,service:'lms'}});
 const result=await dispatchAcceptance({...env,ACCEPTANCE_COMPONENT:'lms'},f.request);
 const host=f.calls.find(c=>c.url.endsWith('/host-shop-cross-shop-acceptance.yml/dispatches'));
 assert.ok(host);
 assert.equal(host.options.method,'POST');
 assert.deepEqual(JSON.parse(host.options.body),{ref:'main',inputs:{deployed_sha:env.ACCEPTANCE_SHA,deployment_run_id:'123'}});
 assert.equal(result.acceptancePassed,false);
 assert.equal(f.calls.filter(c=>c.options.method==='POST').length,2);
});
test('Host Shop release source must finish successfully on the exact trusted LMS workflow',async()=>{
 const lmsEnv={...env,ACCEPTANCE_COMPONENT:'lms'};
 const lmsHealth={...health,service:'lms'};
 const lmsSource={...source,path:'.github/workflows/deploy-google-lms-trigger.yml'};
 const good=fixture({live:lmsHealth,run:lmsSource});
 assert.equal((await verifyAcceptance(lmsEnv,good.request)).sourceVerified,true);
 for(const bad of [{...lmsSource,conclusion:'failure'},{...lmsSource,path:'.github/workflows/ci.yml'},{...lmsSource,head_sha:'b'.repeat(40)}]){
  const f=fixture({live:lmsHealth,run:bad});
  await assert.rejects(verifyAcceptance(lmsEnv,f.request),/ACCEPTANCE_DEPLOYMENT_/);
 }
 const workflow=readFileSync(new URL('../../.github/workflows/host-shop-cross-shop-acceptance.yml',import.meta.url),'utf8');
 assert.ok(workflow.includes('node scripts/gcp/production-acceptance.mjs verify'));
 assert.ok(workflow.includes('actions: read'));
});

test('queued release-result beyond the historical three-minute window is not mistaken for failure',async()=>{
 const lmsEnv={...env,ACCEPTANCE_COMPONENT:'lms'};
 const lmsSource={...source,path:'.github/workflows/deploy-google-lms-trigger.yml'};
 const f=fixture({live:{...health,service:'lms'},run:lmsSource});
 let reads=0,waits=0;
 const result=await verifyAcceptance(lmsEnv,async(url,options)=>{
  if(url.endsWith('/runs/123')){
   reads++;
   return Response.json(reads<=48?{...lmsSource,status:'in_progress',conclusion:null}:lmsSource);
  }
  return f.request(url,options);
 },async(ms)=>{assert.equal(ms,5000);waits++;});
 assert.equal(reads,49);
 assert.equal(waits,48);
 assert.equal(result.sourceVerified,true);
 assert.equal(result.commit,env.ACCEPTANCE_SHA);
});
test('release completion verification remains finite and never trusts a perpetually queued run',async()=>{
 const lmsEnv={...env,ACCEPTANCE_COMPONENT:'lms'};
 const queued={...source,path:'.github/workflows/deploy-google-lms-trigger.yml',status:'in_progress',conclusion:null};
 let reads=0,waits=0;
 await assert.rejects(verifyAcceptance(lmsEnv,async(url)=>{
  if(url.includes('/git/ref/tags/'))return new Response(null,{status:404});
  if(url.endsWith('/runs/123')){reads++;return Response.json(queued);}
  throw Error('unexpected health request before verified completion');
 },async()=>{waits++;}),/ACCEPTANCE_DEPLOYMENT_COMPLETION_TIMEOUT/);
 assert.equal(reads,240);
 assert.equal(waits,240);
});
test('Host Shop blocks unverified manual dispatch and runs cleanup only after fixture provisioning',()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/host-shop-cross-shop-acceptance.yml',import.meta.url),'utf8');
 assert.match(workflow,/deployed_sha:\s*[\s\S]*?required: true/);
 assert.match(workflow,/deployment_run_id:\s*[\s\S]*?required: true/);
 assert.ok(workflow.includes("if: " + "$" + "{{ github.event_name == 'workflow_dispatch' }}"));
 assert.match(workflow,/name: Provision two disposable approved Host Shop identities and match requests\n\s+id: provision/);
 assert.ok(workflow.includes("steps.provision.outcome == 'success' || steps.provision.outcome == 'failure'"));
});

test('Host Shop cancellation cleans partial fixtures but skips cleanup before provisioning starts',()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/host-shop-cross-shop-acceptance.yml',import.meta.url),'utf8');
 const step=workflow.split('      - name: Remove disposable match requests, shops, placements, and QA users\n')[1]?.split('\n      - name:')[0];
 assert.ok(step,'fixture cleanup step must exist');
 const expression=step.match(/if:\s*\$\{\{\s*(.*?)\s*\}\}/)?.[1];
 assert.ok(expression,'fixture cleanup must have an explicit condition');
 assert.match(expression,/\balways\(\)/,'cancellation must not apply the implicit success gate');
 assert.match(step,/run: node scripts\/qa\/host-shop-cross-shop-acceptance\.mjs cleanup/);
 for(const [outcome,expected] of [['success',true],['failure',true],['cancelled',true],['skipped',false],['',false]]){
  const selected=runInNewContext(expression,{always:()=>true,steps:{provision:{outcome}}},{timeout:100});
  assert.equal(selected,expected,`cleanup scheduling after provisioning outcome ${JSON.stringify(outcome)}`);
 }
});

test('other services cannot start Store payment validation',async()=>{
 for(const component of ['admin','marketing','lms']) {
  const f=fixture({live:{...health,service:component}});
  await dispatchAcceptance({...env,ACCEPTANCE_COMPONENT:component},f.request);
  assert.equal(f.calls.some(c=>c.url.includes('/migrate-store-paypal-config.yml/')),false);
 }
});
test('Store payment dispatch is never retried after an ambiguous acknowledgement',async()=>{
 const f=fixture({live:{...health,service:'store'}});let paymentPosts=0;
 await assert.rejects(dispatchAcceptance({...env,ACCEPTANCE_COMPONENT:'store'},async(url,options)=>{
  if(url.includes('/migrate-store-paypal-config.yml/')){paymentPosts++;throw new TypeError('private-token');}
  return f.request(url,options);
 }),/^Error: ACCEPTANCE_DISPATCH_TRANSPORT_FAILED$/);
 assert.equal(paymentPosts,1);
});
test('all four real deployment jobs require native acceptance after deploy, not submission',()=>{
 for(const [file,dependency,component] of [['deploy-admin.yml','deploy-admin','admin'],['deploy-google-lms-trigger.yml','deploy','lms'],['deploy-google-marketing-trigger.yml','deploy','marketing'],['deploy-google-store-runtime.yml','deploy','store']]) {
  const source=readFileSync(new URL('../../.github/workflows/'+file,import.meta.url),'utf8');
  const controller=readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml',import.meta.url),'utf8');
  assert.match(source,/^  workflow_call:/m);
  assert.doesNotMatch(source,/^  (push|workflow_dispatch):/m);
  const invocation=controller.split(`\n  ${component}:\n`)[1]?.split(/\n  [\w-]+:/)[0];
  assert.ok(invocation?.includes(`uses: ./.github/workflows/${file}`));
  const job=component==='marketing'?controller.split('\n  marketing-acceptance:\n')[1]?.split(/\n  [\w-]+:/)[0]:source.slice(source.indexOf('\n  acceptance:'));
  assert.ok(job);
  assert.ok(job.includes(component==='marketing'?'needs: [marketing]':'needs: '+dependency));
  assert.ok(job.includes('uses: ./.github/workflows/registered-apprenticeship-e2e.yml'));
  assert.ok(job.includes("github.event_name == 'workflow_dispatch'"));
  assert.ok(job.includes('component: '+component));
  // Acceptance must bind the exact SHA the release deployed and attested:
  // github.sha directly, or the pinned inputs.requested_sha the deploy
  // workflow checked out and deployed under the owner's
  // newest-fully-tested-build admission rule. Any other source would bind
  // acceptance to a value the release never attested.
  assert.ok(job.includes('deployed_sha: ${{ github.sha }}')||job.includes('deployed_sha: ${{ inputs.requested_sha }}'),'acceptance must bind the exact attested release SHA');
  assert.doesNotMatch(job,/production-acceptance\.mjs dispatch|createWorkflowDispatch/);
 }
});

test('Host Shop acceptance binds to the attested deployment and serving LMS, not the moving main tip',()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/host-shop-cross-shop-acceptance.yml',import.meta.url),'utf8');
 assert.match(workflow,/DEPLOYED_SHA:.*inputs\.deployed_sha.*workflow_run\.head_sha/);
 const provenance=workflow.split('      - name: Verify exact source deployment before security acceptance\n')[1]?.split('\n      - name:')[0];
 assert.ok(provenance);
 assert.ok(provenance.includes('test "$ACCEPTANCE_COMPONENT" = lms'));
 assert.ok(provenance.includes('test -n "$ACCEPTANCE_SHA"'));
 assert.ok(provenance.includes('test -n "$ACCEPTANCE_RUN_ID"'));
 assert.ok(provenance.includes('node scripts/gcp/production-acceptance.mjs verify'));
 const before=workflow.split('      - name: Verify exact source-release and current-main production SHA before QA\n')[1]?.split('\n      - name:')[0];
 const after=workflow.split('      - name: Confirm exact source-release SHA and current main unchanged after test\n')[1]?.split('\n      - name:')[0];
 assert.ok(before && after);
 assert.ok(before.includes('EXPECTED_SHA="'+'$'+'{DEPLOYED_SHA:-$MAIN_SHA}"'));
 assert.ok(before.includes('QA_EXPECTED_MAIN_SHA=$EXPECTED_SHA'));
 assert.ok(after.includes('EXPECTED_SHA="$QA_EXPECTED_MAIN_SHA"'));
 assert.doesNotMatch(before,/test "\$MAIN_SHA" = "\$DEPLOYED_SHA"/);
 assert.doesNotMatch(after,/test "\$MAIN_SHA" = "\$QA_EXPECTED_MAIN_SHA"/);
});

test('Host Shop readiness checks reject changed serving SHA before and after authenticated isolation',async()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/host-shop-cross-shop-acceptance.yml',import.meta.url),'utf8');
 const programs=[...workflow.matchAll(/node --input-type=module -e '\n([\s\S]*?)\n\s*'/g)].map(match=>match[1]);
 assert.equal(programs.length,2);
 const sha='a'.repeat(40);
 const live={ready:true,service:'lms',commit:sha,missing:[]};
 const check=(code,body,ok=true)=>runInNewContext('(async()=>{'+code+'})()',{
   fetch:async(url,options)=>{
    assert.equal(url,'https://lms.elevateforhumanity.org/api/ready');
    assert.equal(options.headers['Cache-Control'],'no-cache');
    return {ok,json:async()=>body};
   },
   process:{env:{EXPECTED_SHA:sha}},
   console:{log(){}},
 });
 for(const code of programs){
  await check(code,live);
  await assert.rejects(async()=>check(code,{...live,commit:'b'.repeat(40)}),/mismatch|changed/i);
  await assert.rejects(async()=>check(code,{...live,ready:false}),/mismatch|changed/i);
  await assert.rejects(async()=>check(code,live,false),/mismatch|changed/i);
 }
 await assert.rejects(async()=>check(programs[0],{...live,service:'admin'}),/mismatch/i);
 await assert.rejects(async()=>check(programs[0],{...live,missing:['supabase']}),/mismatch/i);
});

test('Host Shop failure artifact never uploads raw authenticated browser state',()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/host-shop-cross-shop-acceptance.yml',import.meta.url),'utf8');
 const prepare=workflow.split('      - name: Prepare metadata-only Host Shop failure record\n')[1]?.split('\n      - name:')[0];
 const upload=workflow.split('      - name: Upload metadata-only Host Shop failure record\n')[1]?.split('\n      - name:')[0];
 assert.ok(prepare,'metadata generation must exist on the failure path');
 assert.match(prepare,/if: failure\(\)/);
 assert.match(prepare,/GITHUB_RUN_ID/);
 assert.match(prepare,/GITHUB_SHA/);
 assert.match(prepare,/workflow_sha=/);
 assert.match(prepare,/attested_release_sha=/);
 assert.match(prepare,/QA_EXPECTED_MAIN_SHA/);
 assert.match(workflow,/name: Certify authenticated roster and cross-shop API isolation\n\s+id: browser\n/);
 assert.match(workflow,/name: Remove disposable match requests, shops, placements, and QA users\n\s+id: cleanup\n/);
 assert.match(prepare,/steps\.browser\.outcome/);
 assert.match(prepare,/steps\.cleanup\.outcome/);
 assert.match(prepare,/browser_test_outcome=/);
 assert.match(prepare,/fixture_cleanup_outcome=/);
 assert.doesNotMatch(prepare,/test_status=failed|source_sha=/);
 assert.doesNotMatch(prepare,/SUPABASE_SERVICE_ROLE_KEY|QA_SHOP_A_PASSWORD|test-results\//);
 assert.ok(upload,'only safe failure metadata should be uploaded');
 assert.match(upload,/if: failure\(\)/);
 assert.match(upload,/path: qa-safe-failure\/summary\.txt/);
 assert.doesNotMatch(upload,/test-results\/|playwright-report|\.zip|\.png|\.webm|trace/);
 assert.doesNotMatch(workflow,/name: Upload redacted Playwright failure evidence/);
});


test('Host Shop fixtures are bound to the isolated QA project with no production opt-in',()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/host-shop-cross-shop-acceptance.yml',import.meta.url),'utf8');
 const harness=readFileSync(new URL('../../scripts/qa/host-shop-cross-shop-acceptance.mjs',import.meta.url),'utf8');
 const fixture=readFileSync(new URL('../../scripts/qa/provision-apprenticeship-e2e.mjs',import.meta.url),'utf8');
 const provision=workflow.split('      - name: Provision two disposable approved Host Shop identities and match requests\n')[1]?.split('\n      - name:')[0];
 const cleanup=workflow.split('      - name: Remove disposable match requests, shops, placements, and QA users\n')[1]?.split('\n      - name:')[0];
 assert.ok(provision && cleanup);
 // The retired production opt-in stays retired (owner order, 2026-12-27):
 // it may never be assigned in the workflow or read by harness or fixture.
 assert.doesNotMatch(workflow,/QA_E2E_ALLOW_PRODUCTION_DISPOSABLES:/);
 for(const source of [harness,fixture]) assert.ok(!source.includes('process.env.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES'));
 // Every Supabase credential in the job comes from the isolated QA secrets;
 // the production secret names must not appear anywhere in the workflow.
 assert.match(workflow,/NEXT_PUBLIC_SUPABASE_URL: \$\{\{ secrets\.E2E_SUPABASE_URL \}\}/);
 assert.match(workflow,/NEXT_PUBLIC_SUPABASE_ANON_KEY: \$\{\{ secrets\.E2E_SUPABASE_ANON_KEY \}\}/);
 assert.match(workflow,/SUPABASE_SERVICE_ROLE_KEY: \$\{\{ secrets\.E2E_SUPABASE_SERVICE_ROLE_KEY \}\}/);
 assert.doesNotMatch(workflow,/secrets\.(NEXT_PUBLIC_SUPABASE_URL|NEXT_PUBLIC_SUPABASE_ANON_KEY|SUPABASE_SERVICE_ROLE_KEY|SUPABASE_URL|SUPABASE_ANON_KEY)\b/);
 // The browser leg is served locally from the attested source: no
 // production LMS origin may be pinned for Playwright.
 assert.doesNotMatch(workflow,/PLAYWRIGHT_LMS_URL: https:\/\/lms\.elevateforhumanity\.org/);
 // The validation step accepts only the QA host and refuses the production
 // host by name, so a misbound secret fails loud before provisioning.
 assert.match(workflow,/case "\$\{NEXT_PUBLIC_SUPABASE_URL\}" in\s*https:\/\/isdgjcdabhxxozarmxta\.supabase\.co\) ;;/);
 assert.match(workflow,/https:\/\/cuxzzpsyufcewtmicszk\.supabase\.co\) echo "::error::Refusing to provision against the production database"; exit 1 ;;/);
 // Harness and shared fixture each fail closed on any non-QA host, before
 // any write, with the owner's retired-writes error.
 for(const source of [harness,fixture]) {
  assert.ok(source.includes("!== 'isdgjcdabhxxozarmxta.supabase.co'"),'fixture target must be pinned to the QA host');
  assert.ok(source.includes('production fixture writes are retired (owner order, 2026-12-27)'),'fixture must carry the retired-writes refusal');
 }
 assert.ok(workflow.indexOf('Verify exact source-release and current-main production SHA before QA')<workflow.indexOf('id: provision'));
 assert.match(workflow,/github\.ref == 'refs\/heads\/main'/);
});

const claimObject='b'.repeat(40);
const runOwner=123;
const nativeSource={...source,path:'.github/workflows/release-approved-google-web.yml',head_repository:{full_name:env.GITHUB_REPOSITORY},run_attempt:2,status:'in_progress',conclusion:null};
const nativeNames={admin:'admin / Deploy and verify Admin on Google',marketing:'marketing / Deploy and verify Marketing on Google',lms:'lms / deploy / deploy (lms)',store:'store / Deploy and verify Store on Google'};
const nestedJob=(component,overrides={})=>({name:nativeNames[component],id:811,run_id:runOwner,run_attempt:2,status:'completed',conclusion:'success',...overrides});
function nativeFixture(component,{run=nativeSource,owner=runOwner,jobs=[nestedJob(component)],inventoryCount=jobs.length,live={...health,service:component},compareStatus='diverged'}={}) {
 const calls=[];
 const witness=markerWitnessFixture({sha:env.ACCEPTANCE_SHA,tagObjectSha:claimObject,runId:owner,currentAttempt:2});
 return {calls,async request(url,options) {
  calls.push({url,options});
  const evidence=witness.request(url);if(evidence)return evidence;
  if(url.includes('/compare/'))return Response.json({status:compareStatus});
  if(url.endsWith('/runs/123'))return Response.json(run);
  if(url.includes('/runs/123/jobs?filter=all&per_page=100'))return Response.json({total_count:inventoryCount,jobs});
  if(url.includes('/api/health'))return Response.json(live);
  if(options.method==='POST')return new Response(null,{status:204});
  throw Error('Unexpected source API');
 }};
}
for(const component of Object.keys(nativeNames))test('native '+component+' acceptance attests only its exact claimed parent job while the parent still runs',async()=>{
 const f=nativeFixture(component),delays=[];
 const result=await verifyAcceptance({...env,ACCEPTANCE_COMPONENT:component},f.request,async(ms)=>{delays.push(ms);});
 assert.equal(result.deploymentRun,'123');
 assert.equal(result.deploymentJobId,811);
 assert.equal(result.deploymentJobAttempt,2);
 assert.equal(result.sourceVerified,true);
 assert.equal(result.commit,env.ACCEPTANCE_SHA);
 assert.equal(delays.length,0);
 assert.ok(f.calls.every(call=>!call.url.includes('head_sha=')));
});
test('native acceptance dispatch validates deployment provenance before live and external acceptance',async()=>{
 const f=nativeFixture('admin');
 const result=await dispatchAcceptance(env,f.request,async()=>{throw Error('Unexpected wait');});
 assert.equal(result.deploymentJobId,811);
 assert.equal(result.acceptanceDispatched,true);
 assert.ok(f.calls.findIndex(call=>call.url.includes('/jobs?'))<f.calls.findIndex(call=>call.options.method==='POST'));
 assert.equal(f.calls.filter(call=>call.options.method==='POST').length,2);
});
test('a controller dispatched at a tip ahead of the pin attests when the pin is its ancestor, and only then',async()=>{
 const descendant={...nativeSource,head_sha:'d'.repeat(40)};
 const f=nativeFixture('admin',{run:descendant,compareStatus:'ahead'});
 const result=await verifyAcceptance(env,f.request,async()=>{});
 assert.equal(result.sourceVerified,true);
 assert.equal(result.deploymentJobId,811);
 assert.ok(f.calls.some(call=>call.url.includes('/compare/'+env.ACCEPTANCE_SHA+'...'+'d'.repeat(40))));
 for(const compareStatus of ['behind','diverged']){
  const g=nativeFixture('admin',{run:descendant,compareStatus});
  await assert.rejects(verifyAcceptance(env,g.request,async()=>{}),/ACCEPTANCE_DEPLOYMENT_SOURCE_MISMATCH/);
  assert.equal(g.calls.some(call=>call.url.includes('/api/health')),false);
 }
});
test('a native claim cannot attest a different run, stale SHA, or unrelated workflow',async()=>{
 for(const options of [{owner:124},{run:{...nativeSource,id:124}},{run:{...nativeSource,head_sha:'c'.repeat(40)}},{run:{...nativeSource,head_repository:{full_name:'other/repo'}}},{run:source}]){
  const f=nativeFixture('admin',options);
  await assert.rejects(dispatchAcceptance(env,f.request,async()=>{}),/ACCEPTANCE_DEPLOYMENT_SOURCE_MISMATCH/);
  assert.equal(f.calls.some(call=>call.url.includes('/api/health')||call.options.method==='POST'),false);
 }
});
test('native job must be exact and latest: sibling success, loose name, and older success do not count',async()=>{
 for(const jobs of [
  [nestedJob('marketing')],
  [nestedJob('admin',{name:'Deploy and verify Admin on Google'})],
  [nestedJob('admin',{id:810,run_attempt:1}),nestedJob('admin',{conclusion:'failure'})],
 ]){
  const f=nativeFixture('admin',{jobs,run:{...nativeSource,status:'completed',conclusion:'failure'}});
  await assert.rejects(verifyAcceptance(env,f.request,async()=>{}),/ACCEPTANCE_DEPLOYMENT_NOT_SUCCESSFUL/);
  assert.equal(f.calls.some(call=>call.url.includes('/api/health')),false);
 }
});
test('native acceptance cannot mint a new receipt from an earlier successful deployment',async()=>{
 const older=[nestedJob('admin',{id:810,run_attempt:1})];
 assert.equal(inspectNativeAcceptanceDeployment({source:nativeSource,jobs:{jobs:older,total_count:1},
  claim:{sha:env.ACCEPTANCE_SHA,runId:runOwner},component:'admin',sha:env.ACCEPTANCE_SHA,runId:runOwner}),null);
 assert.throws(()=>inspectNativeAcceptanceDeployment({source:{...nativeSource,status:'completed'},jobs:{jobs:older,total_count:1},
  claim:{sha:env.ACCEPTANCE_SHA,runId:runOwner},component:'admin',sha:env.ACCEPTANCE_SHA,runId:runOwner}),
 /ACCEPTANCE_DEPLOYMENT_NOT_SUCCESSFUL/);
 for(const options of [
  {jobs:[nestedJob('admin'),nestedJob('admin',{id:812})]},
  {jobs:[nestedJob('admin',{run_id:124})]},
  {jobs:[nestedJob('admin',{run_attempt:3})]},
  {inventoryCount:2},
 ]){
  const f=nativeFixture('admin',options);
  await assert.rejects(verifyAcceptance(env,f.request,async()=>{}),/ACCEPTANCE_DEPLOYMENT_JOB_(?:IDENTITY|INVENTORY)_INVALID/);
 }
});
test('native deployment still requires independent live health',async()=>{
 const f=nativeFixture('admin',{live:{...health,commit:'c'.repeat(40)}});
 await assert.rejects(verifyAcceptance(env,f.request,async()=>{}),/ACCEPTANCE_LIVE_REVISION_MISMATCH/);
});

test('production checks recover the latest same-parent deployment on a later job page',async()=>{
 const f=nativeFixture('admin');
 const request=async(url,options)=>{
  if(url.includes('/runs/123/jobs?')){
   const page=new URL(url).searchParams.get('page');
   const old=[nestedJob('admin',{id:400,run_attempt:1,conclusion:'failure'}),...Array.from({length:99},(_,i)=>({id:500+i,name:'other '+i}))];
   return Response.json({total_count:101,jobs:page==='1'?old:[nestedJob('admin')]});
  }
  return f.request(url,options);
 };
 assert.equal((await verifyAcceptance(env,request,async()=>{})).deploymentJobId,811);
});

test('an attempt change during job reads withholds acceptance until the new deployment finishes',async()=>{
 const f=nativeFixture('admin');
 let sourceReads=0, delays=0, healthReads=0;
 const request=async(url,options)=>{
  if(url.endsWith('/runs/123')){
   if(!f.calls.some(call=>call.url.endsWith('/runs/123')))return f.request(url,options);
   sourceReads++;
   return Response.json(sourceReads===1?nativeSource:{...nativeSource,run_attempt:3});
  }
  if(url.includes('/runs/123/jobs?filter=all&per_page=100')){
   const jobs=[nestedJob('admin')];
   if(sourceReads>=3)jobs.push(nestedJob('admin',{id:812,run_attempt:3}));
   return Response.json({total_count:jobs.length,jobs});
  }
  if(url.includes('/api/health')){
   healthReads++;
   assert.ok(sourceReads>=4,'must refetch the active source after inspecting its jobs');
  }
  return f.request(url,options);
 };
 const result=await verifyAcceptance(env,request,async()=>{delays++;});
 assert.equal(delays,1);
 assert.equal(healthReads,1);
 assert.equal(result.deploymentJobAttempt,3);
 assert.equal(result.deploymentJobId,812);
});
