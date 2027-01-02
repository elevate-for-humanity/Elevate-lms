import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {inspectNativeWebJobs,assertNativeWebBuild,nativeAcceptanceJobs,nativeProductionProofJobs} from './verified-service-release.mjs';
const id=55, sha='a'.repeat(40), workflow='deploy-admin.yml';
const jobs=['admin / ownership','admin / Build and upload Admin image','admin / Deploy and verify Admin on Google',...nativeAcceptanceJobs.admin.map(job=>'admin / '+job),...nativeProductionProofJobs]
 .map((name,i)=>({name,id:i+1,run_id:id,status:'completed',conclusion:'success'}));
const inventory=rows=>({total_count:rows.length,jobs:rows});
const proof=rows=>inspectNativeWebJobs({inventory:inventory(rows),workflows:[workflow],sha,parentRunId:id});
test('native evidence survives an interrupted parent without accepting another run',()=>{
 assert.equal(proof(jobs.slice(0,2)).state,'pending');
 assert.equal(proof(jobs).state,'verified');
 assert.throws(()=>proof(jobs.map(job=>({...job,run_id:id+1}))),/MISMATCH/);
});
test('same display names from arbitrary or duplicate jobs cannot replace the original',()=>{
 assert.throws(()=>proof([...jobs,{...jobs[2],id:100}]),/AMBIGUOUS/);
 assert.equal(proof(jobs.map(job=>({...job,name:job.name.replace('admin /','marketing /')}))).state,'pending');
 const wrong=jobs.map((job,i)=>i===2?{...job,conclusion:'skipped'}:job);
 assert.equal(proof(wrong).state,'failed');
});
test('traffic admission requires its own verified nested image job',()=>{
 assert.equal(assertNativeWebBuild({inventory:inventory(jobs),workflow,sha,parentRunId:id}).buildJobId,2);
 assert.throws(()=>assertNativeWebBuild({inventory:inventory(jobs.slice(2)),workflow,sha,parentRunId:id}),/TESTED_BUILD_REQUIRED/);
});

test('an interrupted rollout keeps earlier successful jobs but observes the latest attempt for the failed job',()=>{
 const replacement={...jobs[2],id:25,run_attempt:2,status:'in_progress',conclusion:null};
 assert.equal(proof([...jobs,replacement]).state,'pending');
 assert.equal(proof([...jobs,{...replacement,status:'completed',conclusion:'failure'}]).state,'failed');
 const recovered=proof([...jobs,{...replacement,status:'completed',conclusion:'success'}]);
 assert.equal(recovered.state,'verified');
 assert.ok(recovered.components[0].jobIds.includes(25));
 assert.ok(!recovered.components[0].jobIds.includes(jobs[2].id));
});


test('a launched acceptance or green browser sibling is not completed acceptance proof',()=>{
 const handoff={name:'admin / acceptance',id:41,run_id:id,status:'completed',conclusion:'success'};
 const pending=jobs.filter(job=>!job.name.includes('voicemail-acceptance'));
 assert.equal(proof([...pending,handoff]).state,'pending');
 const failed=jobs.map(job=>job.name.includes('voicemail-acceptance')?{...job,conclusion:'failure'}:job);
 assert.equal(proof(failed).state,'failed');
});

test('passing portal and payment checks cannot substitute for independent production cutover proof',()=>{
 assert.equal(proof(jobs.filter(job=>!job.name.includes('independent-cutover'))).state,'pending');
});


test('the LMS release calls the cross-shop job recognized by the deployment verifier', () => {
  const source = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
  const workflow = file => source('.github/workflows/' + file);
  const job = (yaml, key) => {
    const block = yaml.split('\n  ' + key + ':\n')[1]?.split(/\n  \S/)[0];
    assert.ok(block, 'Missing workflow job: ' + key);
    return block;
  };
  const lms = job(workflow('release-approved-google-web.yml'), 'lms');
  assert.match(lms, /^    uses: \.\/\.github\/workflows\/deploy-google-lms-trigger\.yml$/m);
  const isolation = job(workflow('deploy-google-lms-trigger.yml'), 'isolation-acceptance');
  assert.match(isolation, /^    uses: \.\/\.github\/workflows\/host-shop-cross-shop-acceptance\.yml$/m);
  const suite = workflow('host-shop-cross-shop-acceptance.yml');
  assert.match(suite, /^  workflow_call:$/m);
  const execution = job(suite, 'authenticated-cross-shop');
  const name = execution.match(/^    name: (.+)$/m)?.[1];
  assert.ok(name && nativeAcceptanceJobs.lms.includes('isolation-acceptance / ' + name));
  for (const path of [
    'scripts/gcp/production-acceptance.mjs',
    'scripts/qa/host-shop-cross-shop-acceptance.mjs',
    'tests/e2e/host-shop-cross-shop-production.spec.ts',
    'playwright.config.ts',
  ]) {
    assert.ok(execution.includes(path), 'Missing workflow reference: ' + path);
    assert.ok(source(path).trim(), 'Empty workflow dependency: ' + path);
  }
  const harness = source('scripts/qa/host-shop-cross-shop-acceptance.mjs');
  const fixture = 'scripts/qa/provision-apprenticeship-e2e.mjs';
  assert.ok(harness.includes(fixture) && source(fixture).trim());
});
