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
  // The consolidated provisioner rejects every non-QA host outright;
  // the explicit production opt-in was retired by owner order
  // (2026-12-27), so no shard may supply it in any form.
  assert.notEqual(shard.env.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES,'1');
  assert.notEqual(shard.steps[host].env?.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES,'1');
  assert.notEqual(cleanup.env?.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES,'1');
  const fixture=readFileSync(new URL('../../scripts/qa/provision-apprenticeship-e2e.mjs',import.meta.url),'utf8');
  assert.match(fixture,/if \(qaHostname !== 'isdgjcdabhxxozarmxta\.supabase\.co'\)/);
  assert.doesNotMatch(fixture,/allowProductionDisposables/);
  assert.doesNotMatch(fixture,/process\.env\.QA_E2E_ALLOW_PRODUCTION_DISPOSABLES/);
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

// Both local CI lanes consume this shared config. Do not regress to a
// container-interface bind or a page render as the webServer startup probe.
test('every locally launched browser service binds for localhost and probes HTTP liveness',()=>{
  const origins=readFileSync(new URL('../e2e/helpers/app-origins.ts',import.meta.url),'utf8');
  for(const [app,port] of [['marketing',3000],['admin',3001],['lms',3002]]){
    const line=origins.split('\n').find(line=>line.trim().startsWith(app+': { workspace:'));
    assert.ok(line,app+' must have an explicit local service definition');
    assert.ok(line.includes('port: '+port+','));
    assert.ok(line.includes("readyPath: '/api/ping'"));
  }
  assert.match(config,/url: \`\$\{appOrigin\(app\)\}\$\{E2E_APPS\[app\]\.readyPath\}\`/);
  assert.match(config,/env: \{[\s\S]*?PORT: String\(E2E_APPS\[app\]\.port\),[\s\S]*?HOSTNAME: '127\.0\.0\.1'/);
  assert.match(config,/timeout: 300_000/);
  assert.match(config,/stdout: 'pipe'/);
  assert.match(config,/reuseExistingServer: !process\.env\.CI/);
});


test('production E2E preserves localhost routing and local servers survive client disconnects',()=>{
  const platform=readFileSync(new URL('../../lib/config/platform-config.ts',import.meta.url),'utf8');
  assert.match(platform,/ELEVATE_PLAYWRIGHT_DEV === '1'/);
  // Count the private workflow key only; the public client markers contain
  // the same token as a suffix and must not be mistaken for another private key.
  // Exactly three jobs carry the private key: the shard, the apprenticeship
  // lane, and the authenticated-acceptance job (added Jan 2, 2027, P8). A
  // fourth carrier is a deliberate act that must update this count.
  assert.equal((workflow.match(/^\s+ELEVATE_PLAYWRIGHT_DEV: '1'$/gm) ?? []).length,3);
  assert.equal((workflow.match(/NEXT_PUBLIC_ISOLATED_QA_ORIGINS: '1'/g) ?? []).length,3);
  assert.equal((workflow.match(/NEXT_PUBLIC_ELEVATE_PLAYWRIGHT_DEV: '1'/g) ?? []).length,3);
  assert.match(platform,/NEXT_PUBLIC_ISOLATED_QA_ORIGINS === '1'/);
  const internalOrigin=readFileSync(new URL('../../lib/routing/internal-origin.ts',import.meta.url),'utf8');
  assert.match(internalOrigin,/NEXT_PUBLIC_ISOLATED_QA_ORIGINS === '1'/);
  assert.match(internalOrigin,/NEXT_PUBLIC_ELEVATE_PLAYWRIGHT_DEV === '1'/);
  for(const serverPath of ['apps/marketing/server.js','apps/lms/server.js']){
    const server=readFileSync(new URL('../../'+serverPath,import.meta.url),'utf8');
    assert.match(server,/uncaughtException/);
    assert.match(server,/ECONNRESET/);
    assert.match(server,/clientError/);
    assert.match(server,/Promise\.resolve\(handle\(/);
  }
});


test('public testing lookup keeps unauthenticated rendering non-error while preserving sign-in UX',()=>{
  const route=readFileSync(new URL('../../apps/marketing/app/api/testing/exam-selections/route.ts',import.meta.url),'utf8');
  const booking=readFileSync(new URL('../../components/testing/VerifiedExamBooking.tsx',import.meta.url),'utf8');
  assert.ok(route.includes('authenticated: false, needsSignIn: true, options: []'));
  // Anonymous GET returns a successful explicit sign-in envelope, while a
  // genuine 401 (including older deployments) is also a valid sign-in prompt.
  // An outage or incomplete envelope must remain an error, not look signed out.
  assert.match(route,/if \(response\?\.status === 401\) return NextResponse\.json\(\{ authenticated: false, needsSignIn: true, options: \[\] \}\)/);
  assert.match(route,/return response \?\? NextResponse\.json\(\{ error: 'Sign-in verification is unavailable\.' \}, \{ status: 503 \}\)/);
  assert.match(booking,/if \(response\.status === 401 \|\| \(response\.ok && body\.needsSignIn === true && body\.authenticated === false\)\) \{ setNeedsSignIn\(true\); return; \}/);
  assert.match(booking,/if \(!response\.ok\) throw new Error/);
});
