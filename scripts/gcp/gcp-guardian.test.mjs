import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateWarmth} from './warmth-policy.mjs';
import {desiredPolicies, policiesMatch, ensureLifecycle} from './registry-lifecycle.mjs';
import {planReap} from './orphan-reaper.mjs';
import {evaluateTripwire} from './cost-tripwire.mjs';
import {planUntag} from './release-llm-excess-tag.mjs';
import {planBrowserTagRelease} from './release-browser-excess-tags.mjs';
import {planWorkflowNameCheck} from './delete-retired-vms.mjs';
import {planRepoint, evaluateRunthroughEvidence, canonicalHash} from './repoint-course-qa-runthrough.mjs';
import {createHmac} from 'node:crypto';

const now = Date.parse('2026-12-26T00:00:00Z');
const daysAgo = n => new Date(now - n * 86400000).toISOString();

test('warmth: cold service is ok', () => {
  const v = evaluateWarmth([{name: 'elevate-lms-migration', region: 'us-central1', serviceMin: '0', templateMin: '0', revisions: []}]);
  assert.equal(v.violations.length, 0);
  assert.deepEqual(v.ok, ['elevate-lms-migration@us-central1']);
});

test('warmth: owner-ordered LLM warmth is an allowed exception, not a violation', () => {
  const v = evaluateWarmth([{name: 'elevate-owned-cpu-llm', region: 'us-east1', serviceMin: '1', templateMin: '1', revisions: [{name: 'r1', minScale: '1', serving: true}]}]);
  assert.equal(v.violations.length, 0);
  assert.equal(v.exceptions.length, 1);
  assert.equal(v.exceptions[0].kind, 'allowed');
});

test('warmth: LLM beyond its sanctioned 1 is a violation', () => {
  const v = evaluateWarmth([{name: 'elevate-owned-cpu-llm', region: 'us-east1', serviceMin: '2', templateMin: '1', revisions: []}]);
  assert.equal(v.violations.length, 1);
});

test('warmth: studio-browser serving warmth is a pending exception; a second warm tagged revision is a violation', () => {
  const pending = evaluateWarmth([{name: 'elevate-studio-browser', region: 'us-central1', serviceMin: '0', templateMin: '1', revisions: [{name: 'serving', minScale: '1', serving: true}]}]);
  assert.equal(pending.violations.length, 0);
  assert.equal(pending.exceptions[0].kind, 'pending');
  const bad = evaluateWarmth([{name: 'elevate-studio-browser', region: 'us-central1', serviceMin: '0', templateMin: '1', revisions: [{name: 'serving', minScale: '1', serving: true}, {name: 'tagged', minScale: '1', tags: ['sc-x']}]}]);
  assert.equal(bad.violations.length, 1);
});

test('warmth: unexpected warm QA clone is an enforceable violation', () => {
  const v = evaluateWarmth([{name: 'elevate-admin-paris-qa', region: 'us-central1', serviceMin: '1', templateMin: '0', revisions: []}]);
  assert.equal(v.violations.length, 1);
  assert.equal(v.violations[0].enforceable, true);
});

test('registry policies: desired set matches itself and detects drift', () => {
  assert.equal(policiesMatch(desiredPolicies(), desiredPolicies()), true);
  const drifted = {...desiredPolicies(), 'keep-recent': {action: 'KEEP', mostRecentVersions: {keepCount: 3}}};
  assert.equal(policiesMatch(drifted, desiredPolicies()), false);
});

test('registry lifecycle (D1): dry-run lift patches once and verifies OFF despite the API omitting false', async () => {
  // The Artifact Registry API omits cleanupPolicyDryRun when it is false
  // (proto3 default); OFF must verify from the field's absence, and an
  // already-off repository must not be patched again.
  const repo = {cleanupPolicies: desiredPolicies(), cleanupPolicyDryRun: true, sizeBytes: 1000};
  const patches = [];
  const request = async (url, opts) => {
    if (opts?.method === 'PATCH') { patches.push(opts.body); repo.cleanupPolicyDryRun = false; return {ok: true, json: async () => ({})}; }
    const view = {cleanupPolicies: repo.cleanupPolicies, sizeBytes: repo.sizeBytes};
    if (repo.cleanupPolicyDryRun) view.cleanupPolicyDryRun = true;
    return {ok: true, json: async () => view};
  };
  const first = await ensureLifecycle('token', request);
  assert.equal(first.patched, true);
  assert.equal(first.dryRunOffVerified, true);
  assert.equal(first.cleanupPolicyDryRun, false);
  assert.equal(JSON.parse(patches[0]).cleanupPolicyDryRun, false);
  const second = await ensureLifecycle('token', request);
  assert.equal(second.patched, false);
  assert.equal(second.dryRunOffVerified, true);
});

test('reaper: fresh JIT leftover disk is reaped; old data disk is only listed; preserved trial disk is listed', () => {
  const plan = planReap({
    disks: [
      {name: 'jit-critical-123', zone: 'us-central1-a', sizeGb: 30, users: [], creationTimestamp: daysAgo(3)},
      {name: 'course-data', zone: 'us-central1-a', sizeGb: 100, users: [], creationTimestamp: daysAgo(90)},
      {name: 'elevate-studio-browser-trial-auth', zone: 'us-central1-a', sizeGb: 10, users: [], creationTimestamp: daysAgo(90)},
      {name: 'attached-one', zone: 'us-central1-a', sizeGb: 10, users: ['x'], creationTimestamp: daysAgo(90)},
    ],
    instances: [], addresses: [],
  }, now);
  assert.deepEqual(plan.reapDisks.map(d => d.name), ['jit-critical-123']);
  assert.deepEqual(plan.listed.map(d => d.name).sort(), ['course-data', 'elevate-studio-browser-trial-auth']);
});

test('reaper: terminated instance with non-autodelete disks is listed, never reaped', () => {
  const plan = planReap({
    disks: [], addresses: [],
    instances: [{name: 'old-vm', zone: 'us-central1-a', status: 'TERMINATED', creationTimestamp: daysAgo(60), disks: [{autoDelete: false}]}],
  }, now);
  assert.equal(plan.reapInstances.length, 0);
  assert.equal(plan.listed.length, 1);
});

test('untag: exact sanctioned topology plans an untag of the excess revision only', () => {
  const state = {status: {traffic: [{revisionName: 'serving-rev', percent: 100}, {revisionName: 'mem-rev', tag: 'elevate-owned-cpu-llm-mem'}]}};
  const revs = {'mem-rev': {minScale: '1'}};
  const plan = planUntag(state, revs);
  assert.equal(plan.action, 'untag');
  assert.equal(plan.servingRevision, 'serving-rev');
  assert.equal(plan.excessRevision, 'mem-rev');
});

test('untag: refuses when the tag sits on the serving revision or topology differs', () => {
  const onServing = {status: {traffic: [{revisionName: 'serving-rev', percent: 100, tag: 'elevate-owned-cpu-llm-mem'}]}};
  assert.equal(planUntag(onServing, {}).action, 'refuse');
  const split = {status: {traffic: [{revisionName: 'a', percent: 50}, {revisionName: 'b', percent: 50}]}};
  assert.equal(planUntag(split, {}).action, 'refuse');
});

test('browser untag (D5b): warm excess tags planned; serving, cold, and bound tags left alone', () => {
  const state = {status: {traffic: [
    {revisionName: 'serving-rev', percent: 100},
    {revisionName: 'cand-a', tag: 'sc-aaaaaaa1-bbbbbbb2'},
    {revisionName: 'cand-b', tag: 'sc-ccccccc3-ddddddd4'},
    {revisionName: 'cand-c', tag: 'sc-eeeeeee5-ffffff06'},
    {revisionName: 'cold-one', tag: 'sc-12345678-9abcdef0'},
  ]}};
  const revs = {'cand-a': {minScale: '1'}, 'cand-b': {minScale: '1'}, 'cand-c': {minScale: '1'}, 'cold-one': {minScale: '0'}};
  const plan = planBrowserTagRelease(state, revs, new Set(['sc-eeeeeee5-ffffff06']));
  assert.equal(plan.action, 'untag');
  assert.deepEqual(plan.targets.map(t => t.tag), ['sc-aaaaaaa1-bbbbbbb2', 'sc-ccccccc3-ddddddd4']);
  assert.deepEqual(plan.protectedTags.map(t => t.tag), ['sc-eeeeeee5-ffffff06']);
  assert.deepEqual(plan.coldTags.map(t => t.tag), ['sc-12345678-9abcdef0']);
});

test('browser untag (D5b): refuses on unverified serving topology; unchanged when no excess', () => {
  const split = {status: {traffic: [{revisionName: 'a', percent: 50}, {revisionName: 'b', percent: 50}]}};
  assert.equal(planBrowserTagRelease(split, {}).action, 'refuse');
  const ok = {status: {traffic: [{revisionName: 'a', percent: 100}]}};
  assert.equal(planBrowserTagRelease(ok, {}).action, 'unchanged');
});

test('vm deletion (D4): workflow name check flags runs-on targeting, not conditional references', () => {
  const files = [
    {file: 'a.yml', content: 'jobs:\n  build:\n    runs-on: [self-hosted, elevate-marketing-release-runner]\n'},
    {file: 'b.yml', content: "jobs:\n  build:\n    runs-on: ubuntu-24.04\n    steps:\n      - if: runner.name == 'elevate-marketing-release-runner'\n        run: echo hi\n"},
    {file: 'c.yml', content: 'jobs:\n  build:\n    runs-on:\n      - self-hosted\n      - elevate-marketing-release-runner\n'},
  ];
  const check = planWorkflowNameCheck(files, 'elevate-marketing-release-runner');
  assert.deepEqual(check.targeting.map(t => t.file), ['a.yml', 'c.yml']);
  assert.equal(check.references.length, 3);
});

test('tripwire: normal day is silent', () => {
  const ex = evaluateTripwire({warmth: {violations: []}, billable: [{service: 'elevate-marketing-migration', dailySeconds: [100, 110, 105, 100, 108, 102, 107]}], registryGiB: 900, instances: [{name: 'elevate-pbx', status: 'RUNNING', zone: 'us-central1-a'}]});
  assert.equal(ex.length, 0);
});

test('tripwire: surge, new biller, registry over cap, and stray instance each fire', () => {
  const ex = evaluateTripwire({
    warmth: {violations: [{service: 'x', region: 'us-central1', findings: ['template minScale 1 > allowed 0']}]},
    billable: [
      {service: 'elevate-store-migration', dailySeconds: [1000, 1000, 1000, 1000, 1000, 1000, 90000]},
      {service: 'mystery-svc', dailySeconds: [0, 0, 0, 0, 0, 0, 500]},
    ],
    registryGiB: 9900,
    instances: [{name: 'surprise-vm', status: 'RUNNING', zone: 'us-central1-a'}],
  });
  assert.deepEqual(ex.map(e => e.rule).sort(), ['T1', 'T2', 'T3', 'T4', 'T5']);
});

test('repoint: plan targets the serving tag URL only for the exact approved state', () => {
  const traffic = [
    {revisionName: 'elevate-studio-browser-00103-bem', percent: 100},
    {tag: 'sc-e3039f23-5a3aecc6', revisionName: 'elevate-studio-browser-00103-bem', url: 'https://sc-e3039f23-5a3aecc6---elevate-studio-browser-x.a.run.app'},
    {tag: 'course-qa-711c558f9db9', revisionName: 'elevate-studio-browser-00045-wer', url: 'https://course-qa-711c558f9db9---elevate-studio-browser-x.a.run.app'},
  ];
  const names = ['elevate-course-builder', 'elevate-course-builder-parallel', 'elevate-course-instruction', 'elevate-course-media', 'elevate-course-photo-probe', 'elevate-course-quality', 'elevate-direct-course-release'];
  const targets = names.map(name => ({name, kind: 'job', region: 'us-central1', form: 'inline', value: 'https://course-qa-711c558f9db9---elevate-studio-browser-x.a.run.app/learner/runthrough', containerIndex: 0, occurrences: 1}));
  const plan = planRepoint({traffic, targets});
  assert.equal(plan.action, 'repoint');
  assert.equal(plan.newEndpoint, 'https://sc-e3039f23-5a3aecc6---elevate-studio-browser-x.a.run.app/learner/runthrough');
  assert.equal(planRepoint({traffic, targets: targets.slice(1)}).reason, 'CONSUMER_SET_MISMATCH');
  assert.equal(planRepoint({traffic, targets: targets.map(t => ({...t, form: 'secret'}))}).reason, 'CONSUMER_VALUE_NOT_INLINE');
  const converged = targets.map(t => ({...t}));
  converged[0] = {...converged[0], value: 'https://sc-e3039f23-5a3aecc6---elevate-studio-browser-x.a.run.app/learner/runthrough'};
  const plan2 = planRepoint({traffic, targets: converged});
  assert.equal(plan2.action, 'repoint');
  assert.deepEqual(plan2.alreadyMoved, ['elevate-course-builder@us-central1']);
  const stray = targets.map(t => ({...t}));
  stray[1] = {...stray[1], value: 'https://unrelated.example.com/learner/runthrough'};
  assert.equal(planRepoint({traffic, targets: stray}).reason, 'CONSUMER_VALUE_MISMATCH');
});

test('repoint: runthrough verdict requires the fleet signature and every check passed', () => {
  const secret = 's'.repeat(32);
  const checks = ['desktop', 'mobile', 'pwa', 'film_playback', 'captions', 'knowledge_checks', 'guided_practice', 'independent_practice', 'scenario', 'practical', 'lesson_assessment', 'remediation', 'reassessment', 'progress_save', 'resume', 'completion'];
  const evidence = {contractVersion: 'ultimate-lesson-2026-10-29.1', mediaSha256: 'abc', artifactHash: 'def', lessonBuildId: 'b1', testRunId: 'r1', checkedAt: new Date().toISOString(), observations: checks.map(c => ({check: c, passed: true, action: 'did', observed: 'saw'}))};
  const signature = createHmac('sha256', secret).update(canonicalHash(evidence)).digest('hex');
  const request = {contractVersion: 'ultimate-lesson-2026-10-29.1', mediaSha256: 'abc', artifactHash: 'def', lessonBuildId: 'b1', manufacturing: false};
  assert.equal(evaluateRunthroughEvidence({evidence, signature, secret, request}).pass, true);
  const missing = evaluateRunthroughEvidence({evidence: {...evidence, observations: evidence.observations.slice(1)}, signature, secret, request});
  assert.equal(missing.pass, false);
  assert.deepEqual(missing.failed, ['desktop']);
});
