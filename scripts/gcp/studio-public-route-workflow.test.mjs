import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const root=readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml',import.meta.url),'utf8');
const child=readFileSync(new URL('../../.github/workflows/repair-google-studio-browser.yml',import.meta.url),'utf8');
const edgeChild=readFileSync(new URL('../../.github/workflows/repair-google-studio-public-route.yml',import.meta.url),'utf8');
const sha='a'.repeat(40);

function job(source,name){
 const marker='\n  '+name+':\n',start=source.indexOf(marker);
 assert.ok(start>=0,'missing job '+name);
 return source.slice(start+1).split(/\n  [a-z][a-z0-9-]*:\n/)[0];
}
function step(block,name){
 const marker='      - name: '+name+'\n',start=block.indexOf(marker);
 assert.ok(start>=0,'missing step '+name);
 return block.slice(start).split(/\n      - |\n {0,5}\S/)[0].trimEnd();
}
function needs(block){
 const value=block.match(/^    needs: \[([^\]]+)\]$/m);
 assert.ok(value,'missing explicit job dependencies');
 return value[1].split(',').map(name=>name.trim());
}
function condition(block){
 const multiline=block.match(/^    if: >-\n([\s\S]*?)(?=\n    \S)/m);
 const inline=block.match(/^    if: (.+)$/m);
 const source=(multiline?.[1]||inline?.[1]||'').trim().replace(/^\$\{\{\s*/,'').replace(/\s*\}\}$/,'');
 assert.ok(source,'missing condition');
 return source.replace(/needs\.([a-z][a-z0-9-]*)\./g,(_all,name)=>'needs['+JSON.stringify(name)+'].');
}
function context(studioRequired='false'){
 const states=Object.fromEntries(['admin','marketing','marketing-acceptance','lms','store','release','holder-receipt-protections']
  .map(name=>[name,{result:'success'}]));
 states.release.outputs={studio_required:studioRequired,studio_approved_sha:sha,studio_public_route_required:'false'};
 states['studio-browser']={result:studioRequired==='true'?'success':'skipped'};
 states['studio-public-route']={result:studioRequired==='true'?'skipped':'success'};
 return {needs:states,github:{event_name:'workflow_dispatch',ref:'refs/heads/main',sha},inputs:{requested_sha:sha},
  vars:{GOOGLE_RELEASE_HOLD:'false'},always:()=>true,cancelled:()=>false};
}
const evaluate=(expression,values)=>runInNewContext('Boolean('+expression+')',values,{timeout:100});
const edgeCall=job(root,'studio-public-route'),edge=job(edgeChild,'repair'),runtime=job(root,'studio-browser');
const repair=job(child,'repair'),cutover=job(root,'independent-cutover'),cleanup=job(root,'release-lock-release');

test('edge-only work remains one native child under the existing schema and exact-source controller',()=>{
 assert.deepEqual(needs(edgeCall),['schema','release']);assert.deepEqual(needs(runtime),['schema','release']);
 assert.match(edge,/environment: production/);
 assert.match(edgeCall,/contents: read\n      actions: read\n      id-token: write/);
 assert.match(edgeChild,/permissions:\n  contents: read\n  actions: read\n  id-token: write/);
 assert.match(edgeCall,/uses: \.\/\.github\/workflows\/repair-google-studio-public-route\.yml/);
 assert.match(edgeCall,/requested_sha: .*needs\.release\.outputs\.studio_approved_sha/);
 assert.match(edgeCall,/secrets: inherit/);
 assert.doesNotMatch(edgeCall,/runs-on:|environment:|concurrency:|\n    (?:env|steps):/);
 assert.doesNotMatch(edgeChild,/continue-on-error|actions: write|dispatches|gh api|uses: \.\/\.github\/workflows\//);
 assert.match(edgeChild,/\non:\n  workflow_call:\n    inputs:\n      requested_sha:\n        type: string\n        required: true\npermissions:/);
 assert.doesNotMatch(edgeChild,/\n  (?:workflow_dispatch|workflow_run|push|pull_request|schedule):/);
 assert.doesNotMatch(edge,/repair-studio-browser-cloud-run\.mjs|gcloud run (?:deploy|services update-traffic)/);
 assert.equal([...root.matchAll(/uses: \.\/\.github\/workflows\/repair-google-studio-browser\.yml/g)].length,1);
 assert.equal([...root.matchAll(/uses: \.\/\.github\/workflows\/repair-google-studio-public-route\.yml/g)].length,1);
 assert.equal([...edge.matchAll(/node scripts\/gcp\/repair-studio-public-route\.mjs/g)].length,1);
 assert.equal([...repair.matchAll(/node scripts\/gcp\/repair-studio-public-route\.mjs/g)].length,1);
 assert.match(runtime,/requested_sha: .*needs\.release\.outputs\.studio_approved_sha/);
 assert.match(runtime,/candidate_only: false/);
});

test('edge-only scheduling requires an admitted source-compatible main release and preserves the public hard gate',()=>{
 const expression=condition(edgeCall),allowed=context();
 assert.equal(evaluate(expression,allowed),true);
 // Even a healthy planning probe must receive the independent live verification.
 assert.doesNotMatch(expression,/studio_public_route_required/);
 for(const change of [
  value=>{value.needs.release.outputs.studio_required='true';},
  value=>{value.needs.release.outputs.studio_required='';},
  value=>{value.needs.release.outputs.studio_approved_sha='b'.repeat(40);},
  value=>{value.github.event_name='workflow_run';},
  value=>{value.github.ref='refs/heads/repair';},
  value=>{value.vars.GOOGLE_RELEASE_HOLD='true';},
  value=>{delete value.vars.GOOGLE_RELEASE_HOLD;},
 ]){
  const value=context();change(value);assert.equal(evaluate(expression,value),false);
 }
 assert.doesNotMatch(expression,/always\(\)/,'failed schema/release prerequisites retain GitHub success gating');
});

test('the native route child independently retains main-ref and explicit release-hold admission',()=>{
 const expression=condition(edge);
 assert.equal(evaluate(expression,context()),true);
 // A requested_sha different from the run head is no longer a rejection:
 // the child serves the controller's pinned commit (owner ruling,
 // Dec 27, 2026), and pin integrity is enforced by require-approved-
 // studio-release against the pinned checkout, not by tip equality.
 for(const change of [
  value=>{value.github.event_name='workflow_run';},
  value=>{value.github.event_name='pull_request';},
  value=>{value.github.ref='refs/heads/repair';},
  value=>{value.vars.GOOGLE_RELEASE_HOLD='true';},
  value=>{delete value.vars.GOOGLE_RELEASE_HOLD;},
 ]){
  const value=context();change(value);assert.equal(evaluate(expression,value),false);
 }
 assert.doesNotMatch(expression,/always\(\)/);
});

test('edge repair shares the existing runtime queue without cancellation or a second release lock',()=>{
 for(const block of [edge,repair]){
  assert.match(block,/concurrency:\n      group: google-runtime-us-central1\n      queue: max\n      cancel-in-progress: false/);
 }
 assert.doesNotMatch(edgeChild,/release-coordination\.mjs (?:claim-lock|release-lock)|claim-approved-release\.mjs/);
 assert.doesNotMatch(root,/group: google-runtime-us-central1/,'the controller must remain outside its native children\'s runtime queue');
 assert.match(root,/group: \$\{\{ github\.event_name == 'workflow_run' && format\('google-approved-web-ci-callback-\{0\}', github\.run_id\) \|\| 'google-approved-web-release-controller' \}\}\n  cancel-in-progress: false\n  queue: single/);
 assert.match(job(root,'schema-admission'),/release-coordination\.mjs claim-lock/);
 assert.match(cleanup,/release-coordination\.mjs release-lock/);
});

test('both route paths retain exact approval, established Google identity and full source ancestry',()=>{
 assert.match(edge,/REQUESTED_SHA: .*inputs\.requested_sha/);
 for(const block of [edge,repair]){
  assert.match(block,/fetch-depth: 0/);
  assert.match(block,/persist-credentials: false/);
  assert.match(block,/uses: actions\/setup-node@v6/);
  assert.match(block,/node-version: '?22'?/);
  assert.match(block,/project_id: elegant-racer-299721/);
  assert.match(block,/workload_identity_provider: projects\/484736877039\/locations\/global\/workloadIdentityPools\/elevate-github\/providers\/github-main/);
  assert.match(block,/service_account: elevate-github-deploy@elegant-racer-299721\.iam\.gserviceaccount\.com/);
 }
 assert.match(edge,/GH_TOKEN: .*github\.token/);
 assert.match(edge,/GOOGLE_RELEASE_HOLD: .*vars\.GOOGLE_RELEASE_HOLD/);
 assert.match(edge,/STUDIO_CANDIDATE_ONLY: 'false'/);
 const approval=edge.indexOf('node scripts/gcp/require-approved-studio-release.mjs --wait');
 const mutation=edge.indexOf('node scripts/gcp/repair-studio-public-route.mjs');
 assert.ok(approval>=0&&approval<mutation);
 for(const file of ['plan-approved-studio-release.test.mjs','repair-studio-public-route.test.mjs','studio-public-route-workflow.test.mjs']){
  assert.ok(edge.indexOf(file)>=0&&edge.indexOf(file)<approval);
 }
 const planning=job(root,'release');
 assert.ok(planning.indexOf('uses: actions/setup-node@v6')<planning.indexOf('node --test'));
 assert.match(planning,/node-version: '22'/);
 assert.match(planning,/studio_public_route_required: .*steps\.studio_plan\.outputs\.public_route_required/);
});

test('source-compatible route work must pass ordinary connected-runtime verification before its job succeeds',()=>{
 const route=step(edge,'Verify and repair only the public Studio route');
 const verification=step(edge,'Verify the retained Studio runtime and public connection');
 assert.ok(edge.indexOf(route)<edge.indexOf(verification));
 assert.match(verification,/node --test scripts\/gcp\/verify-studio-connected-runtime\.test\.mjs/);
 assert.match(verification,/node scripts\/gcp\/verify-studio-connected-runtime\.mjs\n?$/);
 assert.doesNotMatch(verification,/--require-exact-source|continue-on-error|if:/);
});

test('runtime-required releases repair the route after cutover and before exact-image verification',()=>{
 const cutoverStep=step(repair,'Restore browser and persistent encrypted provider storage before Admin cutover');
 const route=step(repair,'Verify the public Studio route after protected runtime cutover');
 const verification=step(repair,'Verify the serving Studio and Admin connection after cutover');
 assert.ok(repair.indexOf(cutoverStep)<repair.indexOf(route));
 assert.ok(repair.indexOf(route)<repair.indexOf(verification));
 assert.match(cutoverStep,/require-approved-studio-release\.mjs[\s\S]*repair-studio-browser-cloud-run\.mjs/);
 assert.match(route,/REQUESTED_SHA: .*inputs\.requested_sha/);
 assert.match(route,/GH_TOKEN: .*github\.token/);
 assert.match(route,/GOOGLE_RELEASE_HOLD: .*vars\.GOOGLE_RELEASE_HOLD/);
 assert.match(route,/STUDIO_CANDIDATE_ONLY: 'false'/);
 assert.match(route,/node --test .*plan-approved-studio-release\.test\.mjs .*repair-studio-public-route\.test\.mjs/);
 assert.match(route,/require-approved-studio-release\.mjs[\s\S]*repair-studio-public-route\.mjs/);
 assert.match(verification,/verify-studio-connected-runtime\.mjs --require-exact-source/);
 assert.match(repair,/TESTED_IMAGE_DIGEST: .*needs\.build-browser\.outputs\.digest/);
 assert.doesNotMatch(route,/continue-on-error/);
});

test('direct candidate-only verification cannot modify the public route or run production connected verification',()=>{
 for(const name of ['Verify the public Studio route after protected runtime cutover',
  'Verify the serving Studio and Admin connection after cutover']){
  const block=step(repair,name);
  assert.match(block,/if: \$\{\{ success\(\) && !inputs\.candidate_only \}\}/);
  const expression=block.match(/if: \$\{\{ (.+) \}\}/)[1];
  assert.equal(evaluate(expression,{success:()=>true,inputs:{candidate_only:true}}),false);
  assert.equal(evaluate(expression,{success:()=>false,inputs:{candidate_only:false}}),false);
  assert.equal(evaluate(expression,{success:()=>true,inputs:{candidate_only:false}}),true);
 }
 assert.doesNotMatch(job(child,'build-browser'),/repair-studio-public-route\.mjs/);
 assert.match(child,/Direct launches are candidate-only; production uses the existing controller[\s\S]*default: true/);
});

test('independent cutover requires exactly one completed Studio path and its mutually exclusive peer skipped',()=>{
 assert.ok(needs(cutover).includes('studio-browser'));assert.ok(needs(cutover).includes('studio-public-route'));
 const expression=condition(cutover);
 for(const required of ['true','false']){
  for(const runtimeResult of ['success','skipped','failure','cancelled','in_progress']){
   for(const edgeResult of ['success','skipped','failure','cancelled','in_progress']){
    const value=context(required);
    value.needs['studio-browser'].result=runtimeResult;
    value.needs['studio-public-route'].result=edgeResult;
    const expected=required==='true'
     ? runtimeResult==='success'&&edgeResult==='skipped'
     : runtimeResult==='skipped'&&edgeResult==='success';
    assert.equal(evaluate(expression,value),expected,required+' / '+runtimeResult+' / '+edgeResult);
   }
  }
 }
 const missing=context();missing.needs.release.outputs.studio_required='';
 assert.equal(evaluate(expression,missing),false);
});

test('the new Studio path cannot weaken any existing web, schema or holder cutover gate',()=>{
 const expression=condition(cutover);
 for(const name of ['admin','marketing','marketing-acceptance','lms','store','release','holder-receipt-protections']){
  const value=context();value.needs[name].result='failure';
  assert.equal(evaluate(expression,value),false,name+' failure must block cutover');
 }
 const cancelled=context();cancelled.cancelled=()=>true;assert.equal(evaluate(expression,cancelled),false);
 const branch=context();branch.github.ref='refs/heads/repair';assert.equal(evaluate(expression,branch),false);
 assert.match(job(root,'schema'),/needs\.schema-admission\.result == 'success'/);
 assert.match(job(root,'schema'),/needs\.schema-admission\.outputs\.owner == 'true'/);
 assert.match(cutover,/expected_component: all/);assert.match(cutover,/expected_commit: .*inputs\.requested_sha/);
});

test('release lock cleanup waits for public route work and independent verification without changing ownership rules',()=>{
 for(const name of ['schema-admission','schema','release','course','course-source-compatible','studio-browser','studio-public-route',
  'admin','marketing','lms','store','marketing-acceptance','marketing-reader','holder-writer-rollback','holder-receipt-protections','independent-cutover']){
  assert.ok(needs(cleanup).includes(name),'cleanup must await '+name);
 }
 assert.match(cleanup,/if: \$\{\{ always\(\) && github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main' \}\}/);
 assert.match(cleanup,/REQUESTED_SHA: .*inputs\.requested_sha/);
 assert.match(cleanup,/node scripts\/gcp\/release-coordination\.mjs release-lock/);
});


test('only the newest pending deployment survives while the active release stays protected',()=>{
 const expr=root.match(/^  group: \$\{\{ (.+) \}\}$/m)?.[1];
 assert.ok(expr,'missing event-specific concurrency group');
 const group=(event_name,run_id)=>runInNewContext(expr,{github:{event_name,run_id},format:(pattern,id)=>pattern.replace('{0}',String(id))},{timeout:100});
 assert.equal(group('workflow_dispatch',101),'google-approved-web-release-controller');
 assert.equal(group('workflow_dispatch',102),'google-approved-web-release-controller');
 assert.equal(group('workflow_run',201),'google-approved-web-ci-callback-201');
 assert.equal(group('workflow_run',202),'google-approved-web-ci-callback-202');
 assert.notEqual(group('workflow_run',201),group('workflow_dispatch',101));
 assert.match(root,/concurrency:\n[\s\S]*?cancel-in-progress: false\n  queue: single\njobs:/);
 assert.match(job(root,'ci-complete'),/concurrency:\n      group: google-approved-web-ci-handoff\n      cancel-in-progress: false\n      queue: max/);
 assert.match(job(root,'ci-complete'),/github\.event\.workflow_run\.conclusion == 'success'/);
 assert.match(job(root,'schema-admission'),/release-coordination\.mjs claim-lock/);
 assert.match(cleanup,/release-coordination\.mjs release-lock/);
});
