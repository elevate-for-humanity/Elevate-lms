import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from 'js-yaml';
import { inspectExactPrBrowserEvidence } from '../scripts/ci/require-exact-pr-browser-evidence.mjs';
const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const gate = workflow.split('\n  ci-gate:')[1];
const dependencies = ['preflight', 'typecheck', 'lint', 'enrollment-database', 'website-database', 'diagnostics', 'schema-contract-gate'];
const runBlock = gate
  .match(/^        run: \|\n((?: {10}[^\n]*\n)+)/m)?.[1]
  .replace(/^ {10}/gm, '');
assert.ok(runBlock, 'The CI required gate must contain its diagnostic shell block');
function execute(results) {
  const script = runBlock.replace(/\$\{\{ needs\.([\w-]+)\.result \}\}/g, (_, name) => results[name]);
  return spawnSync('bash', ['-e', '-c', script], { stdio: 'ignore' }).status;
}
test('cancelled workflows can stop while failed workflows still evaluate the required gate', () => {
  assert.match(gate, /if: \$\{\{ !cancelled\(\) \}\}/);
  assert.doesNotMatch(gate, /if: always\(\)/);
  for (const name of dependencies) assert.ok(gate.includes(name));
});
test('the actual required-gate script accepts only a completely successful diagnostic set', () => {
  const success = Object.fromEntries(dependencies.map(name => [name, 'success']));
  assert.equal(execute(success), 0);
  for (const name of dependencies) for (const result of ['failure', 'cancelled', 'skipped']) {
    assert.notEqual(execute({ ...success, [name]: result }), 0, `${name}=${result} must block acceptance`);
  }
});


test('the required gate waits for exact-head browser evidence within a job timeout that exceeds the evidence budget', () => {
  const step = gate.split('      - name: Require completed exact-head browser acceptance for pull requests\n')[1];
  assert.ok(step, 'The required exact-head browser receipt must remain present');
  assert.match(step, /^\s+E2E_EVIDENCE_TIMEOUT_MS:\s*'3300000'\s*$/m, 'The gate waits for browser evidence up to the evidence script default budget instead of failing before any evidence exists');
  assert.match(step, /^\s+run: node scripts\/ci\/require-exact-pr-browser-evidence\.mjs\s*$/m);
  assert.match(gate, /^\s+timeout-minutes: 65\s*$/m, 'The gate job timeout must exceed the maximum evidence budget (60 minutes)');
});

test('browser completion reconciliation is isolated by source repository, branch and exact head', () => {
  const finalizer = readFileSync(new URL('../.github/workflows/resume-ci-browser-gate.yml', import.meta.url), 'utf8');
  const { concurrency } = load(finalizer).jobs.resume;
  const group = concurrency.group;
  assert.equal(group, 'browser-ci-receipt-${{ github.repository }}-${{ github.event.workflow_run.head_repository.id }}-${{ github.event.workflow_run.head_branch }}-${{ github.event.workflow_run.head_sha }}');
  assert.equal(concurrency['cancel-in-progress'], false);
  assert.match(finalizer, /ref: \$\{\{ github\.sha \}\}/, 'Privileged finalizer must keep executing trusted main');
});

const browserWorkflow = load(readFileSync(new URL('../.github/workflows/e2e-desktop-chrome.yml', import.meta.url), 'utf8'));
const browserGate = browserWorkflow.jobs['desktop-chrome'];

function assertCleanupAdmission(job, script, cleanup) {
  const provision = job.steps.find(step => step.run === `node scripts/qa/${script} provision`);
  assert.ok(provision?.id, 'Provisioning needs its own outcome identity');
  assert.ok(cleanup.if.includes('always()'), 'Started fixture cleanup must survive cancellation');
  const expression = cleanup.if.replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');
  const evaluate = Function('steps', 'always', `return (${expression});`);
  const identities = job.steps.filter(step => step.id).map(step => step.id);
  for (const own of ['success', 'failure', 'cancelled', 'skipped', undefined]) {
    // A failure or cancellation in another role group cannot manufacture
    // fixtures for this group or suppress its partial-provision teardown.
    for (const other of ['success', 'failure', 'cancelled', 'skipped']) {
      const steps = Object.fromEntries(identities.map(id => [id, {outcome: id === provision.id ? own : other}]));
      assert.equal(evaluate(steps, () => true), ['success', 'failure', 'cancelled'].includes(own),
        `${script}: own=${own} other=${other}`);
    }
  }
}

// The recovery receipt is a fail-closed pre-browser checkpoint, not a
// diagnostic report. Upload it only after successful provisioning and sealing;
// all post-browser diagnostic uploads must still survive failure/cancellation.
function assertArtifactAdmission(job, firstBrowserStep) {
  const uploads = job.steps.filter(step => step.uses?.startsWith('actions/upload-artifact@'));
  const receipts = uploads.filter(step => step.name === 'Save sealed QA teardown receipt before browser execution');
  assert.equal(receipts.length, 1, 'Exactly one sealed recovery checkpoint is required');
  const receipt = receipts[0];
  assert.equal(receipt.if, undefined, 'Use the default success condition for the pre-browser checkpoint');
  assert.notEqual(receipt['continue-on-error'], true);
  assert.equal(receipt.with.name, 'qa-cleanup-${{ env.QA_PORTAL_E2E_RUN_ID }}');
  assert.equal(receipt.with.path, '${{ runner.temp }}/qa-cleanup-receipt.bin');
  assert.equal(receipt.with['if-no-files-found'], 'error');
  const seal = job.steps.findIndex(step => step.run === 'node scripts/qa/interrupted-shard-receipt.mjs');
  const checkpoint = job.steps.indexOf(receipt);
  const browser = job.steps.findIndex(step => step.name === firstBrowserStep);
  assert.ok(seal >= 0 && seal < checkpoint && checkpoint < browser);
  assert.equal(job.steps[seal].if, undefined);
  assert.notEqual(job.steps[seal]['continue-on-error'], true);
  const provisions = job.steps.filter(step => /^node scripts\/qa\/provision-.* provision$/.test(step.run || ''));
  assert.ok(provisions.length >= 2);
  for (const provision of provisions) assert.ok(job.steps.indexOf(provision) < seal);
  const reports = uploads.filter(step => step !== receipt);
  assert.ok(reports.length, 'Cancelled jobs must retain diagnostic artifact uploads');
  for (const step of reports) assert.equal(step.if, 'always()');
  return reports;
}

test('superseded browser aggregates can stop while every fixture cleanup and artifact upload still runs', () => {
  assert.equal(browserWorkflow.concurrency.group, 'e2e-desktop-chrome-${{ github.head_ref || github.ref_name }}');
  assert.equal(browserWorkflow.concurrency['cancel-in-progress'], '${{ github.run_attempt == 1 }}');
  assert.equal(browserGate.name, 'E2E desktop-chrome');
  assert.deepEqual(browserGate.needs, ['desktop-chrome-shard', 'e2e-apprenticeship-authenticated']);
  assert.equal(browserGate.if, "${{ !cancelled() && (github.event_name != 'pull_request' || github.event.action != 'closed') }}");
  const shard = browserWorkflow.jobs['desktop-chrome-shard'];
  assert.equal(shard.strategy['fail-fast'], false);
  for (const script of [
    'provision-apprenticeship-e2e.mjs',
    'provision-learner-program-holder-e2e.mjs',
    'provision-remaining-portal-e2e.mjs',
  ]) {
    const steps = shard.steps.filter(step => step.run === `node scripts/qa/${script} cleanup`);
    assert.equal(steps.length, 1, `${script} must retain its independent cleanup`);
    assertCleanupAdmission(shard, script, steps[0]);
  }
  assertArtifactAdmission(shard, 'Verify release login, phone and resume regressions before broad cases');
});

test('the actual browser aggregate shell accepts only successful matrix results', () => {
  assert.notEqual(browserGate['continue-on-error'], true);
  assert.equal(browserGate.steps.length, 1);
  const step = browserGate.steps[0];
  assert.equal(step.if, undefined, 'The matrix assertion must not be conditionally bypassed');
  assert.notEqual(step['continue-on-error'], true);
  assert.deepEqual(step.env, {
    SHARD_RESULT: '${{ needs.desktop-chrome-shard.result }}',
    APPRENTICESHIP_AUTHENTICATED_RESULT: '${{ needs.e2e-apprenticeship-authenticated.result }}',
  });
  const results = ['success', 'failure', 'skipped', 'cancelled', 'pending', '', undefined];
  for (const shard of results) for (const apprenticeship of results) {
    const env = { PATH: process.env.PATH || '' };
    if (shard !== undefined) env.SHARD_RESULT = shard;
    if (apprenticeship !== undefined) env.APPRENTICESHIP_AUTHENTICATED_RESULT = apprenticeship;
    const execution = spawnSync('bash', ['-e', '-c', step.run], { env, stdio: 'ignore' });
    assert.equal(execution.error, undefined);
    assert.equal(execution.status, shard === 'success' && apprenticeship === 'success' ? 0 : 1,
      `matrix=${shard} apprenticeship=${apprenticeship} must fail closed unless both succeeded`);
  }
});

test('dedicated apprenticeship job provisions only its required role groups and retains cleanup and evidence', () => {
  const shard = browserWorkflow.jobs['desktop-chrome-shard'];
  const job = browserWorkflow.jobs['e2e-apprenticeship-authenticated'];
  assert.ok(job);
  assert.equal(job.env.NEXT_PUBLIC_SUPABASE_URL, '${{ secrets.E2E_SUPABASE_URL }}');
  assert.equal(job.env.SUPABASE_SERVICE_ROLE_KEY, '${{ secrets.E2E_SUPABASE_SERVICE_ROLE_KEY }}');
  assert.equal(job.env.QA_PORTAL_E2E_RUN_ID, '${{ github.run_id }}-${{ github.run_attempt }}-apprenticeship-authenticated');
  const infra = job.steps.findIndex(step => step.run === 'node scripts/qa/verify-e2e-service-config.mjs --infrastructure-only');
  const provision = job.steps.findIndex(step => step.id === 'provision_remaining');
  const roles = job.steps.findIndex(step => step.name === 'Require dedicated authenticated role credentials');
  assert.ok(infra >= 0 && infra < provision && provision < roles);
  assert.ok(!job.steps.some(step => step.run === 'node scripts/qa/verify-e2e-service-config.mjs'));
  assert.ok(shard.steps.some(step => step.run?.includes('--grep-invert registered-apprenticeship-authenticated')));
  assert.ok(job.steps.some(step => step.run?.includes('pnpm test:e2e tests/e2e/registered-apprenticeship-authenticated.spec.ts')));
  assert.ok(job.steps.some(step => step.name === 'Require dedicated authenticated role credentials'));
  assert.ok(job.steps.some(step => step.name === 'Require complete apprenticeship browser evidence'));
  assert.ok(!job.steps.some(step => step.run?.includes('provision-learner-program-holder-e2e.mjs')));
  for (const script of ['provision-remaining-portal-e2e.mjs', 'provision-apprenticeship-e2e.mjs']) {
    assert.equal(job.steps.filter(step => step.run === `node scripts/qa/${script} provision`).length, 1);
    const cleanup = job.steps.filter(step => step.run === `node scripts/qa/${script} cleanup`);
    assert.equal(cleanup.length, 1);
    assertCleanupAdmission(job, script, cleanup[0]);
  }
  const reports = assertArtifactAdmission(job, 'Run registered apprenticeship authenticated spec');
  const report = reports.find(step => step.name === 'Upload Playwright report');
  assert.equal(report?.if, 'always()');
  assert.equal(report?.with.name, 'e2e-apprenticeship-authenticated');
});

test('cancelled browser workflows or skipped aggregates cannot certify the current PR head', () => {
  const headSha = 'a'.repeat(40);
  const headBranch = 'fix/browser-cancellation';
  const sourceRepository = 'elevate-for-humanity/Elevate-lms';
  const run = {
    id: 123, head_sha: headSha, head_branch: headBranch,
    head_repository: { full_name: sourceRepository },
    path: '.github/workflows/e2e-desktop-chrome.yml', event: 'pull_request',
    status: 'completed', conclusion: 'success',
  };
  const jobs = [browserGate.name, ...[1, 2, 3, 4].map(n => `E2E desktop-chrome shard ${n}/4`), 'Public Host Shop navigation and application (five devices)', 'Email device browsers']
    .map(name => ({ name, status: 'completed', conclusion: 'success' }));
  const evidence = { runs: [run], jobs, sourceRepository, headSha, headBranch };
  assert.equal(inspectExactPrBrowserEvidence(evidence).state, 'verified');
  for (const conclusion of ['failure', 'cancelled', 'skipped']) {
    assert.throws(() => inspectExactPrBrowserEvidence({
      ...evidence, runs: [{ ...run, conclusion }],
    }), /E2E_EXACT_HEAD_FAILED/);
    assert.throws(() => inspectExactPrBrowserEvidence({
      ...evidence, jobs: jobs.map((job, index) => index === 0 ? { ...job, conclusion } : job),
    }), /E2E_REQUIRED_JOB_NOT_SUCCESSFUL:E2E desktop-chrome/);
  }
});


test('a schema preflight failure admits no fixture cleanup before provisioning starts', () => {
  for (const jobName of ['desktop-chrome-shard', 'e2e-apprenticeship-authenticated']) {
    const job = browserWorkflow.jobs[jobName];
    const cleanups = job.steps.filter(step => /^node scripts\/qa\/provision-.* cleanup$/.test(step.run || ''));
    const steps = Object.fromEntries(job.steps.filter(step => step.id).map(step => [step.id, {outcome: 'skipped'}]));
    for (const cleanup of cleanups) {
      const expression = cleanup.if.replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');
      assert.equal(Function('steps', 'always', `return (${expression});`)(steps, () => true), false);
    }
  }
});
