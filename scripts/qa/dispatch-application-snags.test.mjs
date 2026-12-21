import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {dispatchApplicationSnags} from './dispatch-application-snags.mjs';

const target = {pr: 3333, branch: 'stabilization/six-systems-20261213', sha: 'a'.repeat(40)};
const repo = {full_name: 'elevate-for-humanity/Elevate-lms'};
const run = {id: 55, event: 'workflow_dispatch', head_repository: repo, status: 'queued',
  head_sha: target.sha, head_branch: target.branch, path: '.github/workflows/application-snags-synthetic.yml'};

function fixture({before = [], after = [run], response = {workflow_run_id: 55}, observed = run,
  headRepo = repo, remote = target.sha, incomplete = false} = {}) {
  const calls = {posts: [], waits: []};
  const api = (path, body) => {
    if (body) {
      calls.posts.push({path, body});
      if (response instanceof Error) throw response;
      return response;
    }
    if (path === 'pulls/3333') return {number: 3333, state: 'open', base: {repo, ref: 'main'},
      head: {repo: headRepo, ref: target.branch, sha: target.sha}};
    if (path === 'git/ref/heads/' + target.branch) return {
      ref: 'refs/heads/' + target.branch, object: {type: 'commit', sha: remote}};
    if (path.includes('/runs?')) {
      const runs = calls.posts.length ? after : before;
      return {workflow_runs: runs, total_count: runs.length + Number(incomplete)};
    }
    if (path === 'actions/runs/55') return observed;
    throw Error('Unexpected request');
  };
  return {calls, execute: (t = target) => dispatchApplicationSnags(t, {api, wait: ms => calls.waits.push(ms)})};
}

test('dispatches the pinned isolated workflow once and verifies the returned run', async () => {
  const {calls, execute} = fixture();
  const receipt = await execute();
  assert.equal(receipt.status, 'dispatched');
  assert.equal(receipt.runId, 55);
  assert.equal(receipt.sha, target.sha);
  assert.deepEqual(calls.posts, [{path: 'actions/workflows/application-snags-synthetic.yml/dispatches',
    body: {ref: target.branch, inputs: {expected_sha: target.sha}}}]);
});

test('rejects forks, stale heads, unsafe ref values and incomplete inventories before writing', async () => {
  for (const options of [{headRepo: {full_name: 'fork/test'}}, {remote: 'b'.repeat(40)}, {incomplete: true}]) {
    const {calls, execute} = fixture(options);
    await assert.rejects(execute());
    assert.equal(calls.posts.length, 0);
  }
  const {calls, execute} = fixture();
  for (const branch of ['main', 'stabilization/../main', 'stabilization/a?ref=main', 'stabilization/a;echo']) {
    await assert.rejects(execute({...target, branch}));
  }
  await assert.rejects(execute({...target, sha: 'a'.repeat(7)}));
  assert.equal(calls.posts.length, 0);
});

test('reuses a matching active run', async () => {
  const {calls, execute} = fixture({before: [run]});
  assert.equal((await execute()).status, 'already_active');
  assert.equal(calls.posts.length, 0);
});

test('reconciles an empty response or timeout without claiming an older run', async () => {
  for (const response of [null, Error('timeout')]) {
    const old = {...run, status: 'completed', id: 54};
    const {calls, execute} = fixture({response, before: [old], after: [old, run]});
    const result = await execute();
    assert.equal(result.status, 'observed_after_request');
    assert.equal(result.runId, 55);
    assert.equal(calls.posts.length, 1);
  }
});

test('ambiguity or mismatched receipt remains uncertain with no repeat dispatch', async () => {
  for (const options of [{response: null, after: [run, {...run, id: 56}]},
    {observed: {...run, head_sha: 'c'.repeat(40)}}, {observed: {...run, event: 'push'}},
    {observed: {...run, path: 'other.yml'}}, {observed: {...run, id: 56}}]) {
    const {calls, execute} = fixture(options);
    assert.equal((await execute()).status, 'uncertain');
    assert.equal(calls.posts.length, 1);
  }
});

test('readback is bounded after an uncertain POST', async () => {
  const {calls, execute} = fixture({response: Error('network'), after: []});
  assert.equal((await execute()).status, 'uncertain');
  assert.equal(calls.posts.length, 1);
  assert.equal(calls.waits.length, 5);
});

test('optional SHA guard runs before checkout and never interpolates user input in shell', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/application-snags-synthetic.yml', import.meta.url), 'utf8');
  assert.match(workflow, /expected_sha:[\s\S]*required: false/);
  assert.match(workflow, /REQUESTED_SHA: \$\{\{ inputs.expected_sha \}\}/);
  assert.match(workflow, /-n "\$REQUESTED_SHA" && "\$REQUESTED_SHA" != "\$GITHUB_SHA"[\s\S]*exit 1[\s\S]*actions\/checkout/);
  assert.match(workflow, /permissions:\s+contents: read/);
})
