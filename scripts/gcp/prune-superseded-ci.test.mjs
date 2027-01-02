import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { pruneSupersededCi } from './prune-superseded-ci.mjs';
const latestSha = 'a'.repeat(40),
  oldSha = 'b'.repeat(40);
const run = (id, patch = {}) => ({
  id,
  event: 'push',
  head_branch: 'main',
  path: '.github/workflows/ci.yml',
  head_sha: oldSha,
  status: 'in_progress',
  ...patch,
});

test('releases obsolete CI runners while preserving latest tests, releases, workers, PRs and other branches', async () => {
  const inventory = [
    run(1),
    run(2, { head_sha: latestSha }),
    run(3, { event: 'pull_request' }),
    run(4, { head_branch: 'work' }),
    run(5, { path: '.github/workflows/deploy-google-lms-trigger.yml' }),
    run(6, { path: '.github/workflows/dispatch-google-course-queue.yml' }),
    run(7, { status: 'completed' }),
  ];
  const writes = [];
  const api = async (path, method = 'GET') => {
    if (method === 'POST') {
      writes.push(path);
      return {};
    }
    if (path.includes('/jobs?'))
      return { total_count: 1, jobs: [{ name: 'CI Preflight', status: 'queued' }] };
    return path.includes('/workflows/')
      ? { workflow_runs: inventory }
      : inventory.find((r) => path.endsWith('/' + r.id));
  };
  assert.equal((await pruneSupersededCi({ api, latestSha, execute: true })).length, 1);
  assert.deepEqual(writes, ['repos/elevate-for-humanity/Elevate-lms/actions/runs/1/cancel']);
});
test('dry run cannot mutate and completion racing cleanup is preserved', async () => {
  for (const completed of [false, true]) {
    const api = async (path, method = 'GET') => {
      assert.equal(method, 'GET');
      if (path.includes('/jobs?'))
        return { total_count: 1, jobs: [{ name: 'CI Preflight', status: 'queued' }] };
      return path.includes('/workflows/')
        ? { workflow_runs: [run(1)] }
        : run(1, { status: completed ? 'completed' : 'queued' });
    };
    assert.equal((await pruneSupersededCi({ api, latestSha })).length, completed ? 0 : 1);
  }
});
test('incomplete inventories and invalid main identity fail closed', async () => {
  await assert.rejects(pruneSupersededCi({ api: async () => ({}), latestSha }), /INVENTORY/);
  await assert.rejects(
    pruneSupersededCi({
      api: async () => {
        throw Error('must not query');
      },
      latestSha: 'invalid',
    }),
    /INVALID_MAIN/,
  );
});
test('push CI coalesces pending runs by ref, exact dispatch stays independent, and only PR updates cancel active runs', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const policy = workflow.split('concurrency:')[1].split('jobs:')[0];
  assert.ok(policy.includes("group: ${{ github.event_name == 'pull_request' && format('ci-{0}-{1}', github.workflow, github.ref) || github.event_name == 'push' && format('ci-{0}-push-{1}', github.workflow, github.ref) || format('ci-{0}-{1}', github.workflow, github.run_id) }}"));
  assert.doesNotMatch(policy, /github.sha/);
  assert.ok(policy.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}"));
  assert.match(workflow, /Run required Vitest suite/);
});

test('a cancellation conflict is accepted only after a terminal receipt for the same run', async () => {
  for (const terminal of [false, true]) {
    let reads = 0;
    const api = async (path, method = 'GET') => {
      if (method === 'POST') throw Error('RELEASE_API_HTTP_409');
      if (path.includes('/workflows/')) return { workflow_runs: [run(1)] };
      if (path.includes('/jobs?'))
        return { total_count: 1, jobs: [{ name: 'CI Preflight', status: 'queued' }] };
      reads++;
      return run(1, { status: terminal && reads > 1 ? 'completed' : 'in_progress' });
    };
    if (terminal)
      assert.equal(
        (await pruneSupersededCi({ api, latestSha, execute: true }))[0].status,
        'already_completed',
      );
    else
      assert.equal(
        (await pruneSupersededCi({ api, latestSha, execute: true }))[0].status,
        'github_cancellation_conflict',
      );
  }
});

test('normal cancellation must fail before force cancellation of the same obsolete CI run', async () => {
  const writes = [];
  const api = async (path, method = 'GET') => {
    if (method === 'POST') {
      writes.push(path);
      if (path.endsWith('/cancel')) throw Error('RELEASE_API_HTTP_409');
      return {};
    }
    if (path.includes('/jobs?'))
      return { total_count: 1, jobs: [{ name: 'CI Preflight', status: 'queued' }] };
    return path.includes('/workflows/') ? { workflow_runs: [run(1)] } : run(1);
  };
  assert.equal(
    (await pruneSupersededCi({ api, latestSha, execute: true }))[0].status,
    'force_cancellation_requested',
  );
  assert.deepEqual(writes, [
    'repos/elevate-for-humanity/Elevate-lms/actions/runs/1/cancel',
    'repos/elevate-for-humanity/Elevate-lms/actions/runs/1/force-cancel',
  ]);
});

const now=Date.parse('2026-11-02T14:30:00Z');
test('active validation survives newer main commits at any age; only an unstarted queue still retires',async()=>{
 for(const scenario of [
  {age:5,started:true,expected:'active_validation_preserved',writes:0},
  {age:5,started:false,expected:'cancellation_requested',writes:1},
  {age:46,started:true,expected:'active_validation_preserved',writes:0},
  {age:46,started:false,expected:'cancellation_requested',writes:1},
 ]) {
  const current=run(1,{run_started_at:new Date(now-scenario.age*60000).toISOString()});
  const writes=[];
  const api=async(path,method='GET')=>{
   if(method==='POST'){writes.push(path);return {};}
   if(path.includes('/jobs?'))return {total_count:1,jobs:[{name:'Functional Tests & Repo Hygiene',status:scenario.started?'in_progress':'queued'}]};
   return path.includes('/workflows/')?{workflow_runs:[current]}:current;
  };
  assert.equal((await pruneSupersededCi({api,latestSha,execute:true,now}))[0].status,scenario.expected);
  assert.equal(writes.length,scenario.writes);
 }
});
test('main Integrity Gate also finishes before the newest pending commit starts',()=>{
 const workflow=readFileSync(new URL('../../.github/workflows/integrity-gate.yml',import.meta.url),'utf8');
 assert.ok(workflow.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}"));
});
test('missing or truncated job evidence cannot authorize cancellation of recent validation',async()=>{
 for(const jobs of [{},{total_count:101,jobs:[]}]) {
  const current=run(1,{run_started_at:new Date(now-60000).toISOString()});
  const api=async(path,method='GET')=>{
   assert.equal(method,'GET');
   if(path.includes('/jobs?'))return jobs;
   return path.includes('/workflows/')?{workflow_runs:[current]}:current;
  };
  await assert.rejects(pruneSupersededCi({api,latestSha,execute:true,now}),/CI_JOB_INVENTORY_UNAVAILABLE/);
 }
});
