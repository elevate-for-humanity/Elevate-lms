import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {portalRoles} from './require-portal-e2e-identities.mjs';

const workflow = readFileSync(new URL('../../.github/workflows/registered-apprenticeship-e2e.yml', import.meta.url), 'utf8');
const job = workflow.split(/^  production-authenticated-e2e:$/m)[1].split(/^  [\w-]+:$/m)[0];
const condition = job.match(/^    if: (.+)$/m)?.[1];
const concurrency = workflow.match(/^concurrency:\n([\s\S]*?)(?=^\S)/m)?.[1]
  || job.match(/^    concurrency:\n([\s\S]*?)(?=^    \S)/m)?.[1];
const group = concurrency?.match(/^\s+group: (.+)$/m)?.[1];
const queue = concurrency?.match(/^\s+queue: (.+)$/m)?.[1];
// Exercise the actual boolean/string expressions in the checked-in workflow.
// These expressions use operators shared by JavaScript and GitHub Actions.
function evaluate(expression, {github, inputs, cancelled = false}) {
  // GitHub permits an explicit expression wrapper on job-level if conditions.
  const source = expression.replace(/^\s*\$\{\{([\s\S]*?)\}\}\s*$/, '$1');
  return Function('github', 'inputs', 'cancelled', `return (${source});`)(github, inputs, () => cancelled);
}
function event(name, upstream = {}, inputs = {}) {
  return {github: {ref: 'refs/heads/main', event_name: name, event: {workflow_run: upstream}},
    inputs: {deployment_run_id: '', ...inputs}};
}
function reservation(context) {
  if (!/^concurrency:/m.test(workflow) && !evaluate(condition, context)) return null;
  return group.replace(/\$\{\{(.*?)\}\}/g, (_, expression) => evaluate(expression, context));
}

test('skipped deployment notifications cannot reserve the live acceptance lock', () => {
  const active = reservation(event('workflow_dispatch', {}, {deployment_run_id: '40954519648', deployed_sha: 'a'.repeat(40), component: 'lms'}));
  assert.ok(active);
  for (const upstream of [
    {conclusion: 'success', event: 'push', head_branch: 'main'},
    {conclusion: 'failure', event: 'workflow_dispatch', head_branch: 'main'},
    {conclusion: 'cancelled', event: 'workflow_dispatch', head_branch: 'main'},
    {conclusion: 'success', event: 'workflow_dispatch', head_branch: 'feature'},
  ]) {
    assert.equal(reservation(event('workflow_run', upstream)), null,
      `ignored ${JSON.stringify(upstream)} must not cancel ${active}`);
  }
});

test('live checks are serialized and require an explicit deployment receipt', () => {
  const receipt = {deployment_run_id: '123', deployed_sha: 'a'.repeat(40), component: 'admin'};
  assert.equal(reservation(event('workflow_dispatch', {}, receipt)), 'registered-apprenticeship-e2e-deployment');
  assert.equal(reservation(event('workflow_run', {conclusion: 'success', event: 'workflow_dispatch', head_branch: 'main'})), null);
  assert.equal(reservation(event('push')), null);
  assert.equal(reservation(event('workflow_dispatch')), null);
  assert.equal(reservation({...event('workflow_dispatch', {}, receipt), cancelled: true}), null);
  assert.equal(reservation(event('workflow_dispatch', {}, {...receipt, paris_documents: true})), null);
  assert.equal(queue, 'max');
  assert.doesNotMatch(workflow, /^concurrency:/m);
  assert.doesNotMatch(concurrency, /^\s+cancel-in-progress:/m);
  assert.match(job, /Require the attested release to remain live through acceptance/);
});

test('live checks use dedicated accounts and never provision database fixtures', () => {
  assert.doesNotMatch(job, /SUPABASE_SERVICE_ROLE_KEY|provision-(?:remaining|learner|apprenticeship)/);
  assert.match(job, /^    environment: production$/m);
  const credentialBindings = job.split('\n').flatMap(line => {
    const match = line.match(/^      (E2E_[A-Z_]+_(?:EMAIL|PASSWORD)): (.+)$/);
    return match ? [[match[1], match[2]]] : [];
  });
  const requiredBindings = portalRoles.flatMap(role => ['EMAIL', 'PASSWORD'].map(field => {
    const name = `E2E_${role}_${field}`;
    return [name, '${{ secrets.PRODUCTION_' + name + ' }}'];
  }));
  // E2E_WORKONE_PARTICIPANT_EMAIL is bound in the same job env but is not a
  // sign-in credential: it is the explicitly attested fictional participant
  // the dedicated CASE_MANAGER identity must hold for the WorkOne lookup leg
  // (tests/e2e/helpers/workone-qa-fixture.ts). It has no PASSWORD pair, is
  // never signed in with, and is not provisioned by this job — but its
  // binding is part of the job's exact env contract, so it is listed here
  // explicitly rather than swept into the role credentials.
  requiredBindings.push(['E2E_WORKONE_PARTICIPANT_EMAIL', '${{ secrets.PRODUCTION_E2E_WORKONE_PARTICIPANT_EMAIL }}']);
  assert.deepEqual(credentialBindings.sort(), requiredBindings.sort());
  const receipt = job.indexOf('node scripts/gcp/production-acceptance.mjs verify');
  const identity = job.indexOf('node scripts/qa/require-portal-e2e-identities.mjs');
  assert.ok(receipt >= 0 && receipt < identity && identity < job.indexOf('Verify employer onboarding persistence'));
  const desktop = readFileSync(new URL('../../.github/workflows/e2e-desktop-chrome.yml', import.meta.url), 'utf8');
  assert.match(desktop, /NEXT_PUBLIC_SUPABASE_URL: \$\{\{ secrets\.E2E_SUPABASE_URL \}\}/);
  const provisionAdmin = desktop.indexOf('provision-remaining-portal-e2e.mjs provision');
  const provisionLearner = desktop.indexOf('provision-learner-program-holder-e2e.mjs provision');
  assert.ok(provisionAdmin >= 0 && provisionAdmin < provisionLearner);
  const cleanLearner = desktop.indexOf('provision-learner-program-holder-e2e.mjs cleanup');
  const cleanAdmin = desktop.indexOf('provision-remaining-portal-e2e.mjs cleanup');
  assert.ok(provisionLearner < cleanLearner && cleanLearner < cleanAdmin);
});

const mediaJob = workflow.slice(workflow.indexOf('\n  hvac-public-playback:'), workflow.indexOf('\n  production-authenticated-e2e:'));
const mediaCondition = mediaJob.match(/^    if: (.+)$/m)?.[1];

test('full-film acceptance follows attested Marketing workflow path even with a dynamic run-name', () => {
  const realMarketing = {
    path: '.github/workflows/deploy-google-marketing-trigger.yml',
    name: 'Execute Marketing release · ' + 'a'.repeat(40),
    conclusion: 'success', event: 'workflow_dispatch', head_branch: 'main',
  };
  assert.match(mediaCondition, /workflow_run\.path/);
  assert.doesNotMatch(mediaCondition, /workflow_run\.name/);
  assert.equal(evaluate(mediaCondition, event('pull_request')), true);
  assert.equal(evaluate(mediaCondition, event('workflow_dispatch', {}, { component: 'marketing' })), true);
  assert.equal(evaluate(mediaCondition, event('workflow_run', realMarketing)), true);
  for (const upstream of [
    {...realMarketing, name: 'Deploy Google Marketing on trigger', path: '.github/workflows/deploy-admin.yml'},
    {...realMarketing, conclusion: 'failure'},
    {...realMarketing, event: 'push'},
    {...realMarketing, head_branch: 'feature'},
    {...realMarketing, path: '.github/workflows/deploy-google-lms-trigger.yml'},
  ]) assert.equal(evaluate(mediaCondition, event('workflow_run', upstream)), false, JSON.stringify(upstream));
  assert.equal(evaluate(mediaCondition, event('workflow_dispatch', {}, {component:'marketing',employer_only:true})), false);
  assert.equal(evaluate(mediaCondition, event('push')), false);
  assert.equal(evaluate(mediaCondition, event('workflow_dispatch')), false);
});

test('focused employer acceptance shares the lock for the dedicated live employer fixture', () => {
  const inputs = {employer_only:true, deployment_run_id:'123', deployed_sha:'a'.repeat(40), component:'lms'};
  const focused = reservation(event('workflow_dispatch', {}, inputs));
  assert.ok(focused);
  assert.equal(focused, reservation(event('workflow_dispatch', {}, {...inputs, employer_only:false})));
  assert.equal(queue, 'max');
  for (const key of ['deployment_run_id','deployed_sha','component']) {
    assert.equal(reservation(event('workflow_dispatch', {}, {...inputs,[key]:''})), null);
  }
  for (const name of ['Verify public hydration', 'Certify Studio sign-in', 'Run authenticated production functional', 'Run authenticated cross-device']) {
    const step = job.slice(job.indexOf('- name: '+name)).split('\n      - name:')[0];
    assert.match(step, /!cancelled\(\) && steps\.portal-identities\.outcome == 'success' && !inputs.employer_only/);
  }
});

test('Admin release requests both full and isolated employer acceptance only after deployment', () => {
  const admin = readFileSync(new URL('../../.github/workflows/deploy-admin.yml', import.meta.url), 'utf8');
  const acceptance = admin.slice(admin.indexOf('\n  acceptance:'), admin.indexOf('\n  release-result:'));
  assert.match(acceptance, /needs: deploy-admin/);
  assert.match(acceptance,/uses: \.\/\.github\/workflows\/registered-apprenticeship-e2e\.yml/);
  assert.match(acceptance,/employer_only: true/);
  assert.match(acceptance,/deployed_sha: \$\{\{ inputs\.requested_sha \}\}/);
  assert.match(acceptance,/deployment_run_id: .*github\.run_id/);
  assert.doesNotMatch(acceptance,/createWorkflowDispatch|production-acceptance\.mjs dispatch/);
});

test('focused regression reports current tests separately from the attested deployed source', () => {
  const expression = job.match(/^          ref: \$\{\{ (.*?) \}\}$/m)?.[1];
  assert.ok(expression);
  const focused = event('workflow_dispatch', {}, {employer_only:true,deployed_sha:'deployed',deployment_run_id:'123',component:'admin'});
  focused.github.sha = 'current-trusted-main';
  assert.equal(evaluate(expression, focused), 'current-trusted-main');
  assert.equal(evaluate(expression, {...focused,inputs:{...focused.inputs,employer_only:false}}), 'deployed');
  assert.match(job, /Attested deployed commit:/);
  assert.match(job, /Require the attested release to remain live through acceptance/);
});

test('Admin release is the unique employer regression dispatcher after verified deployment', () => {
  // An independent push/workflow_run dispatcher duplicated the attested
  // deploy-admin acceptance job, consuming GitHub Actions runner capacity.
  assert.doesNotMatch(workflow, /^  request-employer-regression:/m);
  const admin = readFileSync(new URL('../../.github/workflows/deploy-admin.yml', import.meta.url), 'utf8');
  const acceptance = admin.slice(admin.indexOf('\n  acceptance:'), admin.indexOf('\n  release-result:'));
  assert.match(acceptance, /needs: deploy-admin/);
  assert.match(acceptance,/uses: \.\/\.github\/workflows\/registered-apprenticeship-e2e\.yml/);
  assert.match(acceptance,/employer_only: true/);
  assert.match(acceptance,/deployed_sha: \$\{\{ inputs\.requested_sha \}\}/);
  assert.match(acceptance,/deployment_run_id: .*github\.run_id/);
  assert.doesNotMatch(acceptance,/createWorkflowDispatch|production-acceptance\.mjs dispatch/);
  assert.equal([...acceptance.matchAll(/employer_only: true/g)].length,1);
});
test('LMS course playback is not skipped by the Marketing-film admission gate', () => {
  const marker = '- name: Verify authenticated HVAC course video playback and full-screen layout on devices';
  const section = job.split(marker)[1]?.split('\n      - name:')[0];
  assert.ok(section, 'Missing independent LMS playback step');
  const condition = section.match(/^        if: \$\{\{ (.+) \}\}$/m)?.[1];
  assert.ok(condition, 'Missing signed-release admission condition');
  const check = (inputs, passed = true) => Function('inputs', 'github', 'steps', 'cancelled', 'return (' + condition.replaceAll('steps.hvac-learner-identity', "steps['hvac-learner-identity']") + ');')({deployment_run_id:'123', deployed_sha:'a'.repeat(40), ...inputs}, {event_name:'workflow_dispatch'}, {'portal-identities': {outcome:'failure'}, 'hvac-learner-identity': {outcome: passed ? 'success' : 'failure'}}, () => false);
  assert.equal(check({component: 'lms'}), true);
  assert.equal(check({component: 'lms', employer_only: true}), false);
  assert.equal(check({component: 'marketing'}), false);
  assert.equal(check({component: 'lms'}, false), false);
  assert.match(section,/EXPECTED_LMS_SHA:/);
  assert.match(section,/hvac-live-lesson-playback\.spec\.ts/);
  const learnerTest = readFileSync(new URL('../../tests/e2e/hvac-live-lesson-playback.spec.ts',import.meta.url),'utf8');
  assert.doesNotMatch(learnerTest,/test\.skip\(/);
  assert.match(learnerTest,/currentTime/);
  assert.match(learnerTest,/videoWidth/);
  assert.match(learnerTest,/data-expanded/);
});

test('changes to live acceptance use the existing unfiltered exact-main CI and native release children',()=>{
 const controller=readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml',import.meta.url),'utf8');
 const ci=readFileSync(new URL('../../.github/workflows/ci.yml',import.meta.url),'utf8').split('permissions:')[0];
 assert.match(ci,/push:\n\s+branches: \[main/);
 assert.doesNotMatch(ci,/paths(?:-ignore)?:/);
 for(const file of ['deploy-admin.yml','deploy-google-marketing-trigger.yml','deploy-google-lms-trigger.yml']){
  const source=readFileSync(new URL('../../.github/workflows/'+file,import.meta.url),'utf8');
  assert.doesNotMatch(source,/\n  push:|\n  workflow_dispatch:/);
  assert.ok(controller.includes('uses: ./.github/workflows/'+file));
  assert.match(file.includes('marketing')?controller:source,/uses: \.\/\.github\/workflows\/registered-apprenticeship-e2e\.yml/);
 }
});

test('Marketing deployment-triggered HVAC playback is pinned to its exact release SHA', () => {
  const expression = mediaJob.split('\n').find(line => line.includes('EXPECTED_MARKETING_SHA: ${{ '))
    ?.split('EXPECTED_MARKETING_SHA: ${{ ')[1]?.split(' }}')[0];
  assert.ok(expression, 'Missing deployed Marketing SHA binding');
  const released = 'b'.repeat(40);
  assert.equal(evaluate(expression, event('workflow_run', {head_sha: released})), released);
  assert.equal(evaluate(expression, event('workflow_dispatch', {}, {deployed_sha: released})), released);
  // A PR runs against existing live Marketing, not an unmerged PR commit.
  assert.equal(evaluate(expression, event('pull_request')), '');
});

test('production authenticated acceptance never uploads request-body traces with persistent passwords', () => {
  // Browser traces include request payloads, including login passwords. Keep
  // all functional checks and separate screenshot/HTML evidence intact.
  const commands = job.match(/^\s*run: pnpm exec playwright test .*$/gm) || [];
  assert.equal(commands.length, 8, 'Every production authenticated browser step must be guarded');
  assert.equal(commands.filter(command => command.includes('--project=store-account')).length, 1);
  for (const command of commands) {
    assert.match(command, /--trace off(?:\s|$)/, 'Production test must opt out of request-body tracing');
    assert.doesNotMatch(command, /--trace retain-on-failure/);
  }
  assert.match(job, /- name: Upload QA evidence/);
  assert.match(job, /- name: Preserve authenticated LMS playback and full-screen acceptance evidence/);
});


test('portal acceptance is separate from the signed exact-head protected merge authority', () => {
  // The old event-driven generic auto-merge workflow no longer exists. Do not
  // restore it or silently drop protection: verify the live architecture.
  const source = readFileSync(new URL('../../.github/workflows/paris-protected-merge.yml', import.meta.url), 'utf8');
  const driver = readFileSync(new URL('../paris-protected-merge.mjs', import.meta.url), 'utf8');
  assert.match(source, /^  workflow_dispatch:/m);
  assert.doesNotMatch(source, /^  pull_request(?:_target)?:/m);
  assert.match(source, /EXPECTED_HEAD_SHA: \$\{\{ inputs\.expected_head_sha \}\}/);
  assert.match(source, /PARIS_MERGE_CHECK_ONLY: \$\{\{ inputs\.check_only \}\}/);
  assert.match(driver, /PARIS_MERGE_EXACT_HEAD_E2E_REQUIRED/);
  const merge = driver.indexOf('const merged = await gh(');
  assert.ok(merge > 0);
  for (const guard of ['PARIS_MERGE_HEAD_MOVED','PARIS_MERGE_POLICY_CHANGED','PARIS_MERGE_CHECKS_REGRESSED']) {
    assert.ok(driver.indexOf(guard) > 0 && driver.indexOf(guard) < merge, guard);
  }
  assert.ok(driver.lastIndexOf('await verifyExactHeadE2E(mergeToken);') < merge);
  assert.match(driver.slice(merge), /body: \{ sha: EXPECTED_HEAD_SHA, merge_method: 'squash'/);
  assert.doesNotMatch(driver, /--admin|--force|--bypass/);
});

test('isolated QA cleanup deletes and verifies disposable career resumes before profiles', () => {
  const source = readFileSync(new URL('./provision-learner-program-holder-e2e.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes("qaHostname !== 'isdgjcdabhxxozarmxta.supabase.co'"));
  const cleanup = source.slice(source.indexOf('async function cleanup()'));
  const remove = cleanup.indexOf("db.from('resumes').delete().eq('user_id', state.learner.id)");
  const verify = cleanup.indexOf("db.from('resumes').select('id').eq('user_id', state.learner.id)");
  const removeProfile = cleanup.indexOf("db.from('profiles').delete().eq('id', identity.fixture.id)");
  assert.ok(remove > 0 && verify > remove && removeProfile > verify,
    'QA resumes must be deleted and read back before disposable profile cleanup');
  assert.ok(cleanup.includes('if (remainingResumes?.length) {'));
  assert.ok(cleanup.includes("throw new Error('QA learner resume cleanup left disposable learner rows')"));
});


test('production browsers require successful identity preflight and never run after missing setup', () => {
  const sections = job.split(/(?=^      - name: )/m).filter(section => /^        run: pnpm exec playwright test /m.test(section));
  assert.equal(sections.length, 8);
  assert.equal(sections.filter(section => section.includes('--project=store-account')).length, 1);
  assert.match(job, /- name: Require all nine roles so authenticated tests cannot silently skip\n        id: portal-identities/);
  for (const section of sections) {
    const expression = section.match(/^        if: \$\{\{ (.+) \}\}$/m)?.[1];
    assert.ok(expression);
    const gate = section.includes('hvac-live-lesson-playback.spec.ts') ? 'hvac-learner-identity' : 'portal-identities';
    const evaluate = Function('inputs', 'github', 'steps', 'cancelled', 'return (' + expression.replaceAll('steps.' + gate, "steps['" + gate + "']") + ');');
    const isStore = section.includes('--project=store-account');
    const inputs = {component:isStore ? 'store' : 'lms', deployed_sha:'a'.repeat(40), deployment_run_id:'123', employer_only:false};
    const github = {event_name:'workflow_dispatch', event:{workflow_run:{}}};
    for (const outcome of ['skipped', 'failure', 'cancelled', 'success']) {
      assert.equal(Boolean(evaluate(inputs, github, {[gate]:{outcome}}, () => false)), outcome === 'success');
    }
    assert.equal(Boolean(evaluate(inputs, github, {[gate]:{outcome:'success'}}, () => true)), false);
    if (isStore) {
      const ready = {[gate]:{outcome:'success'}};
      for (const key of ['component','deployed_sha','deployment_run_id']) {
        assert.equal(Boolean(evaluate({...inputs,[key]:''},github,ready,()=>false)), false);
      }
      assert.equal(Boolean(evaluate({...inputs,employer_only:true},github,ready,()=>false)), false);
    }
  }
});

test('HVAC learner preflight requires tested contracts and exact LMS receipt even when full portal credentials fail', () => {
  const section = job.split('- name: Require dedicated HVAC learner identity independently of full portal acceptance')[1]?.split('\n      - name:')[0];
  assert.ok(section);
  assert.match(section, /--hvac-learner/);
  const expression = section.match(/^        if: \$\{\{ (.+) \}\}$/m)?.[1];
  assert.ok(expression);
  const eligible = Function('inputs','github','steps','cancelled','return (' + expression.replaceAll('steps.identity-contract', "steps['identity-contract']") + ');');
  const inputs = {component:'lms',deployed_sha:'a'.repeat(40),deployment_run_id:'123',employer_only:false};
  const github = {event_name:'workflow_dispatch'};
  const steps = {'identity-contract':{outcome:'success'},'portal-identities':{outcome:'failure'}};
  assert.equal(eligible(inputs,github,steps,()=>false),true);
  for (const key of ['deployed_sha','deployment_run_id','component']) assert.equal(eligible({...inputs,[key]:''},github,steps,()=>false),false);
  assert.equal(eligible({...inputs,employer_only:true},github,steps,()=>false),false);
  assert.equal(eligible(inputs,{event_name:'pull_request'},steps,()=>false),false);
  assert.equal(eligible(inputs,github,{'identity-contract':{outcome:'failure'}},()=>false),false);
  assert.equal(eligible(inputs,github,steps,()=>true),false);
  assert.doesNotMatch(job,/continue-on-error:/);
});
