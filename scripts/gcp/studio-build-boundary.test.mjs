import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {load} from 'js-yaml';
const workflow = readFileSync(new URL('../../.github/workflows/repair-google-studio-browser.yml', import.meta.url), 'utf8');
const {jobs} = load(workflow);
test('Studio CI waits, image builds and container tests do not occupy the shared runtime slot', () => {
  const build = jobs['build-browser'];
  assert.equal(build.concurrency.group, 'google-studio-browser-build-main');
  assert.equal(build.concurrency['cancel-in-progress'], false);
  assert.equal(build.concurrency.queue, 'max');
  const names = build.steps.map(step => step.name);
  const gate = names.indexOf('Require CI acceptance on this exact commit before building');
  const compile = names.indexOf('Build actual immutable Studio browser container');
  const proof = names.indexOf('Prove actual server startup, persistent storage and authorization');
  const publish = names.indexOf('Publish tested browser image');
  assert.ok(gate >= 0 && gate < compile && compile < proof && proof < publish);
  assert.ok(!JSON.stringify(build).includes('repair-studio-browser-cloud-run.mjs'));
  assert.equal(build.outputs.digest, '${{ steps.upload.outputs.digest }}');
});
test('only the tested-image runtime rollout holds the shared lock and retains cutover safeguards', () => {
  const rollout = jobs.repair;
  assert.equal(rollout.needs, 'build-browser');
  assert.equal(rollout.concurrency.group, 'google-runtime-us-central1');
  assert.equal(rollout.concurrency.queue, 'max');
  assert.equal(rollout.concurrency['cancel-in-progress'], false);
  assert.equal(rollout.env.TESTED_IMAGE_DIGEST, '${{ needs.build-browser.outputs.digest }}');
  const source = JSON.stringify(rollout);
  assert.ok(!source.includes('docker build') && !source.includes('Require CI acceptance'));
  for (const safeguard of ['preflight-studio-browser-permissions.mjs', 'verify-studio-service-identity.mjs', 'inspectRegionalCapacity', 'repair-studio-browser-cloud-run.mjs', 'verify-studio-connected-runtime.mjs', 'inputs.candidate_only']) assert.ok(source.includes(safeguard), safeguard);
  const script = readFileSync(new URL('./repair-studio-browser-cloud-run.mjs', import.meta.url), 'utf8');
  assert.ok(script.indexOf('TESTED_IMAGE_DIGEST!==digest') < script.indexOf("command(['run','deploy'"));
});

test('each Studio production or candidate entry point is pinned to the CI-approved exact commit',async()=>{
 const {requireApprovedStudioRelease}=await import('./require-approved-studio-release.mjs');
 const repo='elevate-for-humanity/Elevate-lms',sha='b'.repeat(40);
 const base={GITHUB_REPOSITORY:repo,GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:sha,
  REQUESTED_SHA:sha,GOOGLE_RELEASE_HOLD:'false',STUDIO_CANDIDATE_ONLY:'true',
  GITHUB_WORKFLOW_REF:repo+'/.github/workflows/repair-google-studio-browser.yml@refs/heads/main'};
 let verifies=0;
 const verifyCI=async()=>{verifies++};
 const controller={STUDIO_CANDIDATE_ONLY:'false',GITHUB_WORKFLOW_REF:repo+'/.github/workflows/release-approved-google-web.yml@refs/heads/main'};
 assert.equal((await requireApprovedStudioRelease(base,{verifyCI})).candidateOnly,true);
 assert.equal((await requireApprovedStudioRelease({...base,...controller},{verifyCI})).candidateOnly,false);
 for(const patch of [{REQUESTED_SHA:'a'.repeat(40)},{GOOGLE_RELEASE_HOLD:'true'},
   {STUDIO_CANDIDATE_ONLY:'false'},{...controller,STUDIO_CANDIDATE_ONLY:'true'},
   {GITHUB_WORKFLOW_REF:repo+'/.github/workflows/release-canonical-studio-workspace.yml@refs/heads/main'}]){
  await assert.rejects(requireApprovedStudioRelease({...base,...patch},{verifyCI}),/STUDIO_APPROVED_SOURCE_REQUIRED/);
 }
 assert.equal(verifies,2);
 const legacy=readFileSync(new URL('../../.github/workflows/release-canonical-studio-workspace.yml',import.meta.url),'utf8');
 assert.doesNotMatch(workflow,/\n  push:|\/dispatches/);
 assert.doesNotMatch(legacy,/\n  push:|\/dispatches|\/cancel/);
 assert.match(legacy,/requested_sha/);
 assert.match(workflow,/node scripts\/gcp\/require-approved-studio-release.mjs\n\s+node scripts\/gcp\/repair-studio-browser-cloud-run.mjs/);
});
