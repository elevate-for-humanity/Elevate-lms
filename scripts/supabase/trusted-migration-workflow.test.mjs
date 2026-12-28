import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
// This suite runs in the standalone migration job before any dependency
// installation. Inspect checked-in workflow sections using built-in modules;
// execute the actual inline verifier below rather than importing repo code.
const workflow=readFileSync(new URL('../../.github/workflows/supabase-migrations.yml',import.meta.url),'utf8');
const preflight=workflow.split('  verify-trusted-source:\n')[1]?.split('\n  paris-schema-qa:')[0];
const production=workflow.split('\n  supabase-migrations:\n')[1];
assert.ok(preflight && production,'Both trusted-source and credential-bearing jobs must exist');
const source=preflight.split("node <<'NODE'\n")[1]?.split('\n          NODE')[0]?.replace(/^          /gm,'');
assert.ok(source,'The trusted-source preflight must remain inline');
const sha='a'.repeat(40);
async function check({patch={},main=sha,status=200,compareStatus='ahead',compareHttp=200}={}){
 const writes=[],calls=[],errors=[];
 const process={env:{GITHUB_REPOSITORY:'elevate-for-humanity/Elevate-lms',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:sha,EXPECTED_MIGRATION_SHA:sha,GH_TOKEN:'scoped-test-token',GITHUB_OUTPUT:'test-output',...patch},exitCode:0};
 await runInNewContext(source,{
  process,AbortSignal,console:{error:message=>errors.push(message)},
  require:name=>{assert.equal(name,'node:fs');return {appendFileSync:(file,value)=>writes.push([file,value])};},
  fetch:async(url,options)=>{calls.push(url);assert.equal(options.headers.Authorization,'Bearer scoped-test-token');assert.equal(options.redirect,'error');
   if(url==='https://api.github.com/repos/elevate-for-humanity/Elevate-lms/git/ref/heads/main')return {ok:status===200,status,json:async()=>({object:{sha:main}})};
   if(url.startsWith('https://api.github.com/repos/elevate-for-humanity/Elevate-lms/compare/'))return {ok:compareHttp===200,status:compareHttp,json:async()=>({status:compareStatus})};
   throw new Error('unexpected fetch: '+url);},
 });
 return {writes,calls,errors,exitCode:process.exitCode};
}
test('production credentials and executable source are unreachable until trusted source preflight succeeds',()=>{
 assert.doesNotMatch(preflight,/^    (?:environment|env):/m);
 assert.doesNotMatch(preflight,/\buses:|secrets\./);
 assert.match(production,/^    needs: \[verify-trusted-source, paris-schema-qa\]$/m);
 assert.match(production,/^    environment: production$/m);
 assert.match(production,/EXPECTED_MIGRATION_SHA: \$\{\{ needs\.verify-trusted-source\.outputs\.sha \}\}/);
 const checkout=production.split('      - name: Checkout exact trusted source\n')[1]?.split('\n      - name:')[0];
 assert.ok(checkout);
 assert.match(checkout,/ref: \$\{\{ needs\.verify-trusted-source\.outputs\.sha \}\}/);
 assert.match(checkout,/persist-credentials: false/);
});
test('the actual inline preflight accepts the exact dispatch SHA when it is current main',async()=>{
 const result=await check();
 assert.equal(result.exitCode,0);assert.deepEqual(result.writes,[['test-output','sha='+sha+'\n']]);
});
test('release window: main advancing past the pinned dispatch SHA still admits it when the SHA is an ancestor of main',async()=>{
 const result=await check({main:'c'.repeat(40),compareStatus:'ahead'});
 assert.equal(result.exitCode,0);assert.deepEqual(result.writes,[['test-output','sha='+sha+'\n']]);assert.equal(result.calls.length,2);
});
test('an arbitrary checkout SHA, PR/fork dispatch or missing authority fails before any network or source output',async()=>{
 for(const patch of [{EXPECTED_MIGRATION_SHA:'main'},{GITHUB_REF:'refs/heads/attacker'},{GITHUB_REPOSITORY:'attacker/fork'},{GITHUB_EVENT_NAME:'pull_request'},{GH_TOKEN:''}]){
  const result=await check({patch});
  assert.equal(result.exitCode,1);assert.equal(result.calls.length,0);assert.equal(result.writes.length,0);
 }
});
test('a pinned SHA that is not an ancestor of main, and denied policy reads, never admit the database credential job',async()=>{
 // Live main replaced by an unrelated history: the compare verdict is not
 // ahead/identical, so the window does not apply and admission fails closed
 // after both reads.
 const diverged=await check({main:'b'.repeat(40),compareStatus:'diverged'});
 assert.equal(diverged.exitCode,1);assert.equal(diverged.calls.length,2);assert.equal(diverged.writes.length,0);
 // A well-formed SHA that was never main history: the release window
 // cannot apply, so the same two reads reject it with no output.
 const foreign=await check({patch:{EXPECTED_MIGRATION_SHA:'b'.repeat(40)},compareStatus:'diverged'});
 assert.equal(foreign.exitCode,1);assert.equal(foreign.calls.length,2);assert.equal(foreign.writes.length,0);
 const behind=await check({main:'b'.repeat(40),compareStatus:'behind'});
 assert.equal(behind.exitCode,1);assert.equal(behind.writes.length,0);
 // Denied/unavailable policy read: fails on the first read, no compare call.
 for(const options of [{status:403},{status:404}]){
  const result=await check(options);
  assert.equal(result.exitCode,1);assert.equal(result.calls.length,1);assert.equal(result.writes.length,0);
 }
});


const qaName='Verify exact reviewed publication migration on isolated QA before production';
const productionName='Audit or apply only the checksum-pinned reviewed release';
const block=name=>production.split('      - name: '+name+'\n')[1]?.split('\n      - name:')[0];
const qaStep=block(qaName), productionStep=block(productionName);
function admitted(step,inputs,{ok=true,outcome='skipped'}={}) {
 assert.ok(step,'Reviewed release gate step must exist');
 const raw=step.match(/^        if: (.+)$/m)?.[1];
 assert.ok(raw,'Gate requires an explicit admission condition');
 const expression=raw.replace(/^\$\{\{\s*/,'').replace(/\s*\}\}$/,'');
 return Function('inputs','steps','success',`return (${expression});`)(inputs,{publication_qa:{outcome}},()=>ok);
}
test('only explicit reviewed production apply can execute the isolated QA write gate',()=>{
 assert.equal(admitted(qaStep,{scope:'reviewed-2912',apply:true}),true);
 for(const inputs of [{scope:'audit-all',apply:false},{scope:'audit-all',apply:true},{scope:'reviewed-2912',apply:false},{scope:'reviewed-2912'},{scope:'attacker-scope',apply:true}])
  assert.equal(admitted(qaStep,inputs),false);
 assert.equal(admitted(qaStep,{scope:'reviewed-2912',apply:true},{ok:false}),false);
});
test('production apply fails closed when isolated QA fails, is skipped, is cancelled or remains pending',()=>{
 for(const outcome of ['failure','skipped','cancelled','pending','',undefined])
  assert.equal(admitted(productionStep,{scope:'reviewed-2912',apply:true},{outcome}),false);
 assert.equal(admitted(productionStep,{scope:'reviewed-2912',apply:true},{outcome:'success'}),true);
 assert.equal(admitted(productionStep,{scope:'reviewed-2912',apply:true},{outcome:'success',ok:false}),false);
 assert.equal(admitted(productionStep,{scope:'reviewed-2912',apply:false}),true,'Reviewed read-only audit needs no QA write');
 assert.equal(admitted(productionStep,{scope:'audit-all',apply:false}),false,'Legacy audit stays on its separate read-only steps');
});
test('QA gate runs only trusted source after checks with existing scoped runtime inputs and built-in contracts',()=>{
 const lintAt=production.indexOf('      - name: Lint reviewed source and migration history');
 const qaAt=production.indexOf('      - name: '+qaName);
 const applyAt=production.indexOf('      - name: '+productionName);
 assert.ok(lintAt>=0&&lintAt<qaAt&&qaAt<applyAt);
 assert.match(qaStep,/^        id: publication_qa$/m);
 assert.match(qaStep,/^        run: node scripts\/supabase\/verify-reviewed-publication-qa\.mjs$/m);
 assert.doesNotMatch(qaStep,/continue-on-error|secrets\.|\|\| true|workflow_dispatch/);
 assert.match(production,/SUPABASE_ACCESS_TOKEN: \$\{\{ secrets\.SUPABASE_ACCESS_TOKEN \}\}/);
 assert.match(production,/node --test [^\n]*scripts\/supabase\/verify-reviewed-publication-qa\.test\.mjs/);
 const tests=production.split('      - name: Lint reviewed source and migration history\n')[1]?.split('\n      - name:')[0];
 assert.doesNotMatch(tests,/pnpm|npm |yarn|install/,'Standalone production checks must not install repository dependencies');
});

test('native PARIS QA applies the exact source without access to production credentials',()=>{
 const qa=workflow.split('  paris-schema-qa:\n')[1]?.split('\n  supabase-migrations:')[0];
 assert.ok(qa);
 assert.match(qa,/^    needs: verify-trusted-source$/m);
 assert.doesNotMatch(qa,/environment: production|secrets\./);
 assert.match(qa,/ref: \$\{\{ needs\.verify-trusted-source\.outputs\.sha \}\}/);
 assert.match(qa,/image: postgres:17-alpine/);
 assert.match(qa,/PGHOST: 127\.0\.0\.1/);
 assert.match(qa,/run: node scripts\/supabase\/verify-paris-schema-qa.mjs/);
});
