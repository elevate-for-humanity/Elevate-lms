import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as yaml from 'js-yaml';

const workflow = yaml.load(readFileSync(new URL('../../.github/workflows/e2e-desktop-chrome.yml', import.meta.url), 'utf8'));
function admitted(condition, eventName, action, cancelled = false) {
  const expression = condition.replace(/^\$\{\{\s*|\s*\}\}$/g, '');
  return Function('github', 'cancelled', `return (${expression});`)(
    { event_name: eventName, event: { action } }, () => cancelled,
  );
}

test('closed PR events cancel the same branch group without admitting any new runner jobs', () => {
  assert.ok(workflow.on.pull_request.types.includes('closed'));
  assert.equal(workflow.concurrency.group, 'e2e-desktop-chrome-${{ github.head_ref || github.ref_name }}');
  assert.equal(workflow.concurrency['cancel-in-progress'], '${{ github.run_attempt == 1 }}');
  for (const [name, job] of Object.entries(workflow.jobs)) {
    assert.equal(admitted(job.if, 'pull_request', 'closed'), false, name);
  }
});

test('current PR checks and manual acceptance retain all browser jobs', () => {
  for (const action of ['opened', 'synchronize', 'reopened']) {
    assert.ok(workflow.on.pull_request.types.includes(action));
    for (const job of Object.values(workflow.jobs)) assert.equal(admitted(job.if, 'pull_request', action), true);
  }
  for (const job of Object.values(workflow.jobs)) assert.equal(admitted(job.if, 'workflow_dispatch'), true);
  assert.equal(admitted(workflow.jobs['desktop-chrome'].if, 'pull_request', 'opened', true), false);
  assert.deepEqual(workflow.jobs['desktop-chrome-shard'].strategy.matrix.shard, [1, 2, 3, 4]);
  assert.equal(workflow.jobs['desktop-chrome'].name, 'E2E desktop-chrome');
  assert.deepEqual(workflow.jobs['desktop-chrome'].needs, ['desktop-chrome-shard', 'e2e-apprenticeship-authenticated']);
});

test('each ref has seven independent browser slots and retries reuse the same slots', () => {
  const shards = workflow.jobs['desktop-chrome-shard'];
  function slots(ref) {
    const groups = shards.strategy.matrix.shard.map(shard =>
      shards.concurrency.group.replace('${{ matrix.shard }}', shard));
    for (const name of ['e2e-apprenticeship-authenticated', 'public-host-shop-category', 'email-device-browsers']) {
      groups.push(workflow.jobs[name].concurrency.group);
    }
    return groups.map(group => group.replace('${{ github.ref }}', ref));
  }

  const first = slots('refs/pull/1/merge');
  const second = slots('refs/pull/2/merge');
  const manual = slots('refs/heads/main');
  assert.equal(new Set([...first, ...second, ...manual]).size, 21);
  for (const group of first) assert.ok(!group.includes('${{'), group);
  for (const job of Object.values(workflow.jobs).filter(job => job.concurrency)) {
    assert.equal(job.concurrency['cancel-in-progress'], false);
    assert.equal(job.concurrency.queue, 'max');
  }
});

test('one PR runs all four shards in one wave inside the gate budget', () => {
  // The per-ref matrix caps each run at four concurrent shard
  // jobs. max-parallel 2 forced two waves (66-117m makespan) past the
  // 55-minute CI Required Gate evidence budget on every PR.
  assert.equal(workflow.jobs['desktop-chrome-shard'].strategy['max-parallel'], 4);
});
