import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {load} from 'js-yaml';

const workflow=load(readFileSync(new URL('../../.github/workflows/supabase-migrations.yml',import.meta.url),'utf8'));
const preflight=workflow.jobs['verify-trusted-source'];
const gate=preflight.steps.find(step=>step.id==='source');
const source=gate.run.split("node <<'NODE'\n")[1].split('\nNODE')[0];
const sha='a'.repeat(40);
async function check({patch={},main=sha,status=200}={}){
 const writes=[],calls=[],errors=[];
 const process={env:{GITHUB_REPOSITORY:'elevate-for-humanity/Elevate-lms',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:sha,EXPECTED_MIGRATION_SHA:sha,GH_TOKEN:'scoped-test-token',GITHUB_OUTPUT:'test-output',...patch},exitCode:0};
 await runInNewContext(source,{
  process,AbortSignal,console:{error:message=>errors.push(message)},
  require:name=>{assert.equal(name,'node:fs');return {appendFileSync:(file,value)=>writes.push([file,value])};},
  fetch:async(url,options)=>{calls.push(url);assert.equal(url,'https://api.github.com/repos/elevate-for-humanity/Elevate-lms/git/ref/heads/main');assert.equal(options.headers.Authorization,'Bearer scoped-test-token');assert.equal(options.redirect,'error');return {ok:status===200,status,json:async()=>({object:{sha:main}})};},
 });
 return {writes,calls,errors,exitCode:process.exitCode};
}
test('production credentials and executable source are unreachable until trusted source preflight succeeds',()=>{
 assert.equal(preflight.environment,undefined);
 assert.equal(preflight.env,undefined);
 assert.ok(preflight.steps.every(step=>!step.uses&&!JSON.stringify(step).includes('secrets.')));
 const production=workflow.jobs['supabase-migrations'];
 assert.equal(production.needs,'verify-trusted-source');
 assert.equal(production.environment,'production');
 assert.equal(production.env.EXPECTED_MIGRATION_SHA,'${{ needs.verify-trusted-source.outputs.sha }}');
 assert.equal(production.steps[0].with.ref,'${{ needs.verify-trusted-source.outputs.sha }}');
 assert.equal(production.steps[0].with['persist-credentials'],false);
});
test('the actual inline preflight accepts only exact dispatch SHA still serving as current main',async()=>{
 const result=await check();
 assert.equal(result.exitCode,0);assert.deepEqual(result.writes,[['test-output','sha='+sha+'\n']]);
});
test('an arbitrary checkout SHA, PR/fork dispatch or missing authority fails before any network or source output',async()=>{
 for(const patch of [{EXPECTED_MIGRATION_SHA:'b'.repeat(40)},{EXPECTED_MIGRATION_SHA:'main'},{GITHUB_REF:'refs/heads/attacker'},{GITHUB_REPOSITORY:'attacker/fork'},{GITHUB_EVENT_NAME:'pull_request'},{GH_TOKEN:''}]){
  const result=await check({patch});
  assert.equal(result.exitCode,1);assert.equal(result.calls.length,0);assert.equal(result.writes.length,0);
 }
});
test('main movement and denied policy read never admit the database credential job',async()=>{
 for(const options of [{main:'b'.repeat(40)},{status:403},{status:404}]){
  const result=await check(options);
  assert.equal(result.exitCode,1);assert.equal(result.calls.length,1);assert.equal(result.writes.length,0);
 }
});
