import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (file) => readFileSync(new URL('../../.github/workflows/' + file, import.meta.url), 'utf8');
const registered = source('registered-apprenticeship-e2e.yml');
const hostShop = source('host-shop-cross-shop-acceptance.yml');
const call = (workflow) => workflow.match(/^  workflow_call:\n([\s\S]*?)(?=^  \S)/m)?.[1] || '';

test('web acceptance workflows preserve dispatch and require typed native release inputs', () => {
  for (const workflow of [registered, hostShop]) {
    assert.match(workflow, /^  workflow_dispatch:/m);
    for (const input of ['component', 'deployed_sha', 'deployment_run_id']) {
      assert.match(call(workflow), new RegExp('^      ' + input + ':\\n        required: true\\n        type: string$', 'm'));
    }
  }
  assert.match(call(registered), /employer_only:\n        type: boolean\n        default: false/);
});

test('inherited dispatch gates retain exact receipt and distinguish public and authenticated testing', () => {
  const [publicJob, remaining] = registered.split(/^  production-authenticated-e2e:$/m);
  const [authenticatedJob, focusedJob] = remaining.split(/^  paris-document-proof:$/m);
  const gate = (job) => job.match(/^    if: (.*)$/m)?.[1] || '';
  assert.match(gate(publicJob), /inputs\.paris_documents != true/);
  assert.match(gate(authenticatedJob), /inputs\.paris_documents != true/);
  assert.match(gate(focusedJob), /inputs\.paris_documents == true/);
  for (const job of [authenticatedJob, focusedJob]) {
    assert.match(gate(job), /github\.ref == 'refs\/heads\/main'/);
    assert.match(gate(job), /github\.event_name == 'workflow_dispatch'/);
    assert.match(job, /environment: production/);
  }
  for (const input of ['deployment_run_id','deployed_sha','component']) {
    assert.ok(gate(authenticatedJob).includes("inputs." + input + " != ''"));
  }
  assert.match(focusedJob, /"\$COMPONENT" == "lms" && "\$SOURCE_SHA" == "\$GITHUB_SHA" && "\$SOURCE_RUN" =~ \^\[1-9\]\[0-9\]\*\$/);
  const focusedBrowser=focusedJob.indexOf('run: node tests/browser/paris-production-workspace.mjs');
  assert.ok(focusedJob.indexOf('run: node scripts/gcp/production-acceptance.mjs verify') < focusedBrowser);
  assert.ok(focusedJob.indexOf('Record this production verification attempt') < focusedBrowser);
  assert.ok(focusedJob.indexOf('Retain the credential-free exact-commit PARIS receipt') > focusedBrowser);
  assert.match(publicJob, /name: Public HVAC playback \(\$\{\{ matrix\.device \}\}\)/);
  assert.equal([...publicJob.matchAll(/^          - device: ([-\w]+)/gm)].length, 5);
  assert.match(publicJob, /github\.event_name == 'workflow_dispatch' && inputs\.component == 'marketing'/);
  const publicBrowser = publicJob.indexOf('run: pnpm exec playwright test');
  assert.ok(publicJob.indexOf('node scripts/gcp/production-acceptance.mjs verify') < publicBrowser);
  assert.ok(publicJob.lastIndexOf('node scripts/gcp/production-acceptance.mjs verify') > publicBrowser);
  assert.match(authenticatedJob, /name: Full portal authenticated persistence and responsive design/);
  assert.match(authenticatedJob, /name: employer-onboarding-e2e-results-.*inputs\.component.*inputs\.employer_only.*github\.run_attempt/);
});

test('Host Shop native calls stay LMS-only and keep production QA protected', () => {
  const job = hostShop.split(/^  authenticated-cross-shop:$/m)[1];
  assert.match(job, /name: Authenticated cross-shop isolation \(QA stack\)/);
  assert.match(job, /github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
  assert.match(job, /test "\$ACCEPTANCE_COMPONENT" = lms/);
  const verify = job.indexOf('node scripts/gcp/production-acceptance.mjs verify');
  const ready = job.indexOf('Verify exact source-release and current-main production SHA before QA');
  const provision = job.indexOf('host-shop-cross-shop-acceptance.mjs provision');
  const browser = job.indexOf('host-shop-cross-shop-production.spec.ts');
  const after = job.indexOf('Confirm exact source-release SHA and current main unchanged after test');
  const cleanup = job.indexOf('host-shop-cross-shop-acceptance.mjs cleanup');
  assert.ok(verify >= 0 && verify < ready && ready < provision && provision < browser && browser < after && after < cleanup);
});

test('native LMS isolation caller supplies every required Host Shop input', () => {
  const caller = source('deploy-google-lms-trigger.yml');
  const job = caller.match(/^  isolation-acceptance:\n([\s\S]*?)(?=^  \S)/m)?.[1] || '';
  assert.match(job, /uses: \.\/\.github\/workflows\/host-shop-cross-shop-acceptance\.yml/);
  assert.match(job, /^      component: lms$/m);
  // The release controller pins both the deployed image and the QA checkout.
  const deploy = caller.match(/^  deploy:\n([\s\S]*?)(?=^  \S)/m)?.[1] || '';
  assert.match(deploy, /^      image_sha: \$\{\{ inputs\.requested_sha \}\}$/m);
  assert.match(job, /^      deployed_sha: \$\{\{ inputs\.requested_sha \}\}$/m);
  assert.match(job, /^      deployment_run_id: \$\{\{ format\('\{0\}', github\.run_id\) \}\}$/m);
});
