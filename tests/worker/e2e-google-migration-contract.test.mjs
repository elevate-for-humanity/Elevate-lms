import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {load} from 'js-yaml';

const workflow=readFileSync(new URL('../../.github/workflows/e2e-desktop-chrome.yml',import.meta.url),'utf8');
const config=readFileSync(new URL('../../playwright.config.ts',import.meta.url),'utf8');
const jobs=load(workflow).jobs;
const shard=jobs['desktop-chrome-shard'];

test('browser shards connect to the separately provisioned QA project',()=>{
  assert.equal(shard.env.NEXT_PUBLIC_SUPABASE_URL,'${{ secrets.E2E_SUPABASE_URL }}');
  assert.equal(shard.env.SUPABASE_SERVICE_ROLE_KEY,'${{ secrets.E2E_SUPABASE_SERVICE_ROLE_KEY }}');
  const preflight=shard.steps.findIndex(step=>step.run==='node scripts/qa/verify-e2e-service-config.mjs --infrastructure-only');
  const rolePreflight=shard.steps.findIndex(step=>step.run==='node scripts/qa/verify-e2e-service-config.mjs');
  const remaining=shard.steps.findIndex(step=>step.run==='node scripts/qa/provision-remaining-portal-e2e.mjs provision');
  const learner=shard.steps.findIndex(step=>step.run==='node scripts/qa/provision-learner-program-holder-e2e.mjs provision');
  const host=shard.steps.findIndex(step=>step.run==='node scripts/qa/provision-apprenticeship-e2e.mjs provision');
  const cleanup=shard.steps.find(step=>step.run?.trim()==='node scripts/qa/provision-apprenticeship-e2e.mjs cleanup');
  assert.ok(preflight>=0 && preflight<remaining && remaining<learner && learner<host && host<rolePreflight);
  assert.ok(cleanup);
  assert.match(cleanup.if,/always\(\)/);
  // The consolidated provisioner rejects every non-QA host by default;
  // isolated PR shards must never supply its explicit production opt-in.
  assert.notEqual(shard.env.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES,'1');
  assert.notEqual(shard.steps[host].env?.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES,'1');
  assert.notEqual(cleanup.env?.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES,'1');
  const fixture=readFileSync(new URL('../../scripts/qa/provision-apprenticeship-e2e.mjs',import.meta.url),'utf8');
  assert.match(fixture,/if \(!\(allowProductionDisposables && qaHostname === 'cuxzzpsyufcewtmicszk\.supabase\.co'\)\)/);
});
test('same dedicated QA identities are used for both legacy TEST and canonical E2E variables',()=>{
  for(const role of ['ADMIN','PROGRAM_HOLDER']){
    assert.equal(shard.env['TEST_'+role+'_EMAIL'],shard.env['E2E_'+role+'_EMAIL']);
    assert.equal(shard.env['E2E_'+role+'_EMAIL'],'${{ secrets.E2E_'+role+'_EMAIL }}');
  }
});
test('all authenticated responsive roles map to distinct required QA variable names',()=>{
  for(const role of ['APPRENTICE','EMPLOYER','INSTRUCTOR','STAFF','CASE_MANAGER','HOST_SHOP','LEARNER']){
    for(const part of ['EMAIL','PASSWORD']){
      const key='E2E_'+role+'_'+part;
      assert.equal(shard.env[key],'${{ secrets.'+key+' }}');
    }
  }
});
test('broad gate stops bounded failures without marking the suite successful',()=>{
  assert.match(config,/maxFailures: process\.env\.CI \? 12 : undefined/);
  assert.deepEqual(shard.strategy.matrix.shard,[1,2,3,4]);
  const broad = shard.steps.find(step=>step.name === 'Run all cases in this desktop-chrome shard').run;
  assert.match(broad,/node scripts\/qa\/balance-desktop-browser-shard\.mjs .*matrix\.shard.*"\$manifest"/);
  assert.match(broad,/pnpm test:e2e --test-list "\$manifest" --reporter=line,html,json/);
});
test('superseded workflows can cancel and the aggregate admits only a passing matrix',()=>{
  const aggregate=jobs['desktop-chrome'];
  assert.equal(aggregate.if,"${{ !cancelled() && (github.event_name != 'pull_request' || github.event.action != 'closed') }}");
  assert.deepEqual(aggregate.needs,['desktop-chrome-shard','e2e-apprenticeship-authenticated']);
  const check=aggregate.steps.find(step=>step.env?.SHARD_RESULT==='${{ needs.desktop-chrome-shard.result }}');
  assert.ok(check,'The gate needs the matrix result');
  assert.equal(check.env.APPRENTICESHIP_AUTHENTICATED_RESULT,'${{ needs.e2e-apprenticeship-authenticated.result }}');
  for(const shardResult of ['success','failure','skipped','cancelled','']) for(const apprenticeshipResult of ['success','failure','skipped','cancelled','']){
    assert.equal(spawnSync('bash',['-c',check.run],{env:{SHARD_RESULT:shardResult,APPRENTICESHIP_AUTHENTICATED_RESULT:apprenticeshipResult}}).status,shardResult==='success'&&apprenticeshipResult==='success'?0:1);
  }
});

test('two-phase preflight checks schema before any fixture and validates generated role aliases before browsers',()=>{
  const script=readFileSync(new URL('../../scripts/qa/verify-e2e-service-config.mjs',import.meta.url),'utf8');
  const remaining=readFileSync(new URL('../../scripts/qa/provision-remaining-portal-e2e.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(script,/if \(process\.argv\.includes\('--infrastructure-only'\)\) process\.exit\(0\)/);
  assert.match(script,/await auditE2EApplicationDocumentSchema\(db\)/);
  assert.match(remaining,/TEST_ADMIN_EMAIL=\$\{user\.email\}/);
  assert.match(remaining,/TEST_ADMIN_PASSWORD=\$\{user\.password\}/);
  const steps=shard.steps;
  const full=steps.findIndex(step=>step.run==='node scripts/qa/verify-e2e-service-config.mjs');
  const browsers=steps.findIndex(step=>step.run==='node scripts/verify-playwright-runtime.mjs chromium');
  assert.ok(full>=0 && full<browsers);
});
