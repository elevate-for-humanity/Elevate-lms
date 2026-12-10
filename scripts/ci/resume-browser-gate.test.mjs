import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import test from 'node:test';
import { resumeBrowserGate } from './resume-browser-gate.mjs';
const repository = 'elevate-for-humanity/Elevate-lms', sha = 'a'.repeat(40), branch = 'fix/memory';
const identity = { head_sha: sha, head_branch: branch, head_repository: { full_name: repository }, event: 'pull_request' };
const ci = { ...identity, repository: { full_name: repository }, id: 100, path: '.github/workflows/ci.yml', status: 'completed', conclusion: 'failure', run_attempt: 1 };
const browser = { ...identity, id: 200, path: '.github/workflows/e2e-desktop-chrome.yml', status: 'completed', conclusion: 'success', repository: { full_name: repository } };
const pr = { number: 42, state: 'open', head: { sha, ref: branch, repo: { full_name: repository } }, base: { ref: 'main', repo: { full_name: repository } } };
const expected = ['CI Preflight', 'TypeScript — marketing', 'TypeScript — admin', 'TypeScript — lms', 'Lint', 'Canonical Enrollment Database', 'Website edit transactions', 'Functional Tests & Repo Hygiene'];
const jobs = [...expected.map(name => ({ name, status: 'completed', conclusion: 'success' })), {
  id: 999, name: 'CI Required Gate', status: 'completed', conclusion: 'failure', steps: [
    { name: 'Require every CI diagnostic to pass', conclusion: 'success' },
    { name: 'Require completed exact-head browser acceptance for pull requests', conclusion: 'failure' },
  ],
}];
const browserJobs = ['E2E desktop-chrome', ...[1, 2, 3, 4].map(n => `E2E desktop-chrome shard ${n}/4`), 'Public Host Shop navigation and application (five devices)', 'Email device browsers'].map(name => ({ name, status: 'completed', conclusion: 'success' }));
function harness(changes = {}, eventId = 200) {
  const posts = [], reads = [];
  const request = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (options.method === 'POST') { posts.push(path); return { ok: true, status: 201 }; }
    reads.push(path);
    const routes = {
      '/actions/runs/200': browser,
      [`/commits/${sha}/pulls`]: [pr],
      '/actions/workflows/ci.yml/runs': { workflow_runs: [ci] },
      '/actions/runs/100/jobs': { jobs, total_count: jobs.length },
      '/actions/workflows/e2e-desktop-chrome.yml/runs': { workflow_runs: [browser] },
      '/actions/runs/200/jobs': { jobs: browserJobs, total_count: browserJobs.length },
      '/pulls/42': pr,
      '/actions/runs/100': ci,
      ...changes,
    };
    const value = routes[path.replace(`/repos/${repository}`, '')];
    if (value === undefined) throw Error('Unexpected API call ' + path);
    return { ok: true, status: 200, json: async () => structuredClone(typeof value === 'function' ? value(reads) : value) };
  };
  return { posts, reads, request, run: (deliveryId = eventId) => resumeBrowserGate({ repository, token: 'test-only', event: { workflow_run: { id: deliveryId } }, request }) };
}
test('only the failed receipt is retried after all exact-head browser and CI evidence passes', async () => {
  const h = harness(); const result = await h.run();
  assert.equal(result.state, 'resumed');
  assert.deepEqual(h.posts, [`/repos/${repository}/actions/jobs/999/rerun`]);
});
test('a later CI attempt without new browser completion evidence cannot create a rerun loop', async () => {
  const h = harness({ '/actions/workflows/ci.yml/runs': { workflow_runs: [{ ...ci, run_attempt: 2 }] } });
  assert.equal((await h.run()).state, 'ignored'); assert.equal(h.posts.length, 0);
});

test('after diagnostics were retried, browser completion during or after the gate can resume only that gate', async () => {
  for (const eventId of [100, 200]) {
    for (const completion of ['2026-12-06T05:04:45Z', '2026-12-06T05:06:10Z']) {
      const h = laterAttemptHarness({ completion, eventId });
      assert.equal((await h.run()).state, 'resumed');
      assert.deepEqual(h.posts, [`/repos/${repository}/actions/jobs/999/rerun`]);
    }
  }
});

function laterAttemptHarness({ attempt = 2, gateAttempt = attempt, start = '2026-12-06T05:04:00Z',
  completion = '2026-12-06T05:06:10Z', browserJobData, eventId = 200 } = {}) {
  const retried = { ...ci, run_attempt: attempt };
  const retriedJobs = jobs.map(job => job.id !== 999 ? job : {
    ...job, run_attempt: gateAttempt, completed_at: '2026-12-06T05:05:00Z',
    steps: job.steps.map(step => step.conclusion === 'failure' ? { ...step, started_at: start } : step),
  });
  const completedJobs = browserJobData ?? browserJobs.map(job => ({ ...job, completed_at: completion }));
  return harness({
    '/actions/runs/100': retried,
    '/actions/workflows/ci.yml/runs': { workflow_runs: [retried] },
    '/actions/runs/100/jobs': { total_count: retriedJobs.length, jobs: retriedJobs },
    '/actions/runs/200/jobs': { total_count: completedJobs.length, jobs: completedJobs },
  }, eventId);
}

test('replaying both completion notifications spends the same browser evidence only once', async () => {
  const completedJobs = browserJobs.map(job => ({ ...job, completed_at: '2026-12-06T05:06:10Z' }));
  const run = () => ({ ...ci, run_attempt: h.posts.length ? 3 : 2 });
  const currentJobs = () => ({
    total_count: jobs.length,
    jobs: jobs.map(job => job.id !== 999 ? job : {
      ...job, id: h.posts.length ? 1000 : 999, run_attempt: run().run_attempt,
      steps: job.steps.map(step => step.conclusion !== 'failure' ? step : {
        ...step, started_at: h.posts.length ? '2026-12-06T05:10:00Z' : '2026-12-06T05:04:00Z',
      }),
    }),
  });
  const h = harness({
    '/actions/runs/100': run,
    '/actions/workflows/ci.yml/runs': () => ({ workflow_runs: [run()] }),
    '/actions/runs/100/jobs': currentJobs,
    '/actions/runs/200/jobs': { total_count: completedJobs.length, jobs: completedJobs },
  });

  assert.equal((await h.run(browser.id)).state, 'resumed');
  assert.equal((await h.run(ci.id)).reason, 'NO_NEW_BROWSER_EVIDENCE');
  assert.equal((await h.run(browser.id)).reason, 'NO_NEW_BROWSER_EVIDENCE');
  assert.deepEqual(h.posts, [`/repos/${repository}/actions/jobs/999/rerun`]);
});

test('a later gate cannot reuse prior browser completion, unrelated jobs, or incomplete timing evidence', async () => {
  const prior = '2026-12-06T05:03:00Z';
  const later = '2026-12-06T05:06:10Z';
  for (const changes of [
    { completion: prior }, { completion: '2026-12-06T05:04:00Z' },
    { gateAttempt: 1 }, { start: null }, { completion: null },
    { browserJobData: browserJobs.map((job, i) => ({ ...job, completed_at: i === 0 ? null : later })) },
    { browserJobData: [...browserJobs.map(job => ({ ...job, completed_at: prior })),
      { name: 'Unrelated cleanup', completed_at: later }] },
  ]) {
    const h = laterAttemptHarness(changes);
    assert.equal((await h.run()).reason, 'NO_NEW_BROWSER_EVIDENCE');
    assert.deepEqual(h.posts, []);
  }
});
test('failed, absent or skipped diagnostics never become green through a receipt retry', async () => {
  for (const selected of [jobs.slice(1), jobs.map((job, i) => i === 0 ? { ...job, conclusion: 'failure' } : job), jobs.map((job, i) => i === 0 ? { ...job, conclusion: 'skipped' } : job)]) {
    const h = harness({ '/actions/runs/100/jobs': { jobs: selected, total_count: selected.length } });
    assert.equal((await h.run()).state, 'ignored'); assert.equal(h.posts.length, 0);
  }
});
test('pending and failed browsers release the finalizer without any retry', async () => {
  for (const change of [{ status: 'in_progress', conclusion: null }, { conclusion: 'failure' }]) {
    const h = harness({ '/actions/workflows/e2e-desktop-chrome.yml/runs': { workflow_runs: [{ ...browser, ...change }] } });
    assert.equal((await h.run()).reason, 'BROWSERS_NOT_GREEN'); assert.equal(h.posts.length, 0);
  }
});
test('newer failed browser attempt blocks an earlier passing browser run', async () => {
  const h = harness({ '/actions/workflows/e2e-desktop-chrome.yml/runs': { workflow_runs: [{ ...browser, id: 201, conclusion: 'failure' }, browser] } });
  assert.equal((await h.run()).state, 'ignored'); assert.equal(h.posts.length, 0);
});
test('closed, retargeted and changed-head PRs are not enqueued', async () => {
  for (const change of [{ state: 'closed' }, { head: { ...pr.head, sha: 'b'.repeat(40) } }, { base: { ...pr.base, ref: 'work' } }]) {
    const h = harness({ [`/commits/${sha}/pulls`]: [{ ...pr, ...change }] });
    assert.equal((await h.run()).state, 'ignored'); assert.equal(h.posts.length, 0);
  }
});
test('wrong source repository or workflow cannot cause a privileged retry', async () => {
  for (const change of [{ repository: { full_name: 'other/repo' } }, { path: '.github/workflows/untrusted.yml' }, { event: 'workflow_dispatch' }]) {
    const h = harness({ '/actions/runs/200': { ...browser, ...change } });
    assert.equal((await h.run()).state, 'ignored'); assert.equal(h.posts.length, 0);
  }
});
test('incomplete job inventory and changed live PR fail closed before writing', async () => {
  const a = harness({ '/actions/runs/100/jobs': { jobs, total_count: jobs.length + 1 } });
  await assert.rejects(a.run(), /JOBS_INCOMPLETE/); assert.equal(a.posts.length, 0);
  const b = harness({ '/pulls/42': { ...pr, head: { ...pr.head, sha: 'b'.repeat(40) } } });
  await assert.rejects(b.run(), /PR_HEAD_OR_BASE_CHANGED/); assert.equal(b.posts.length, 0);
});
test('a concurrent rerun cannot be retried a second time', async () => {
  const h = harness({ '/actions/runs/100': { ...ci, run_attempt: 2 } });
  await assert.rejects(h.run(), /RUN_CHANGED/); assert.equal(h.posts.length, 0);
});
test('missing required browser job cannot certify receipt', async () => {
  const partial = browserJobs.slice(1);
  const h = harness({ '/actions/runs/200/jobs': { jobs: partial, total_count: partial.length } });
  await assert.rejects(h.run(), /REQUIRED_JOB_NOT_SUCCESSFUL/); assert.equal(h.posts.length, 0);
});

test('CI completion resumes the receipt when browsers finished first', async () => {
  const h = harness({}, 100);
  assert.equal((await h.run()).state, 'resumed');
  assert.equal(h.posts.length, 1);
});
test('an old CI completion cannot retry a newer or incomplete CI run', async () => {
  const h = harness({ '/actions/workflows/ci.yml/runs': { workflow_runs: [{ ...ci, id: 101 }] } }, 100);
  assert.equal((await h.run()).state, 'ignored'); assert.equal(h.posts.length, 0);
  const pending = harness({ '/actions/workflows/ci.yml/runs': { workflow_runs: [{ ...ci, status: 'in_progress', conclusion: null }] } });
  assert.equal((await pending.run()).state, 'ignored'); assert.equal(pending.posts.length, 0);
});

test('only failed CI and successful browser completions can reserve a finalizer runner', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/resume-ci-browser-gate.yml', import.meta.url), 'utf8');
  const parsed = load(workflow);
  const condition = parsed.jobs.resume.if;
  assert.equal(condition,
    "github.event.workflow_run.event == 'pull_request' && ((github.event.workflow_run.name == 'CI' && github.event.workflow_run.conclusion == 'failure') || (github.event.workflow_run.name == 'E2E desktop-chrome' && github.event.workflow_run.conclusion == 'success'))");
  assert.equal(parsed.concurrency, undefined, 'Irrelevant completion events must never reserve a workflow-wide slot');
  assert.equal(parsed.jobs.resume.concurrency.queue, 'max', 'Retain both genuine completion events on this head');
});

test('irrelevant terminal conclusions stop after authenticating the source record', async () => {
  for (const original of [ci, browser]) {
    const required = original === ci ? 'failure' : 'success';
    for (const conclusion of ['cancelled', 'skipped', 'timed_out', 'neutral', 'success', 'failure'].filter(x => x !== required)) {
      const h = harness({ ['/actions/runs/' + original.id]: { ...original, conclusion } }, original.id);
      assert.equal((await h.run()).state, 'ignored');
      assert.deepEqual(h.reads, [`/repos/${repository}/actions/runs/${original.id}`]);
      assert.deepEqual(h.posts, []);
    }
  }
});

test('failed CI completion still reconciles when browsers finished first', async () => {
  const h = harness({}, ci.id);
  assert.equal((await h.run()).state, 'resumed');
  assert.deepEqual(h.posts, [`/repos/${repository}/actions/jobs/999/rerun`]);
});

test('the finalizer retries a transient authenticated read but never the rerun POST', async () => {
  for (const lostResponse of [false, true]) {
    const h = harness();
    let reads = 0, writes = 0;
    const delays = [];
    const request = async (url, options) => {
      if (options.method === 'POST') {
        writes++;
        if (lostResponse) throw Object.assign(Error('lost response'), { code: 'ECONNRESET' });
        return new Response('', { status: 503 });
      }
      if (url.endsWith('/actions/runs/100') && ++reads === 1)
        return new Response('', { status: 503, headers: { 'Retry-After': '2' } });
      return h.request(url, options);
    };
    await assert.rejects(resumeBrowserGate({
      repository, token: 'test-only', event: { workflow_run: { id: 200 } }, request,
      sleep: async ms => delays.push(ms),
    }), lostResponse ? /lost response/ : /CI_RESUME_HTTP_503/);
    assert.equal(writes, 1);
    assert.deepEqual(delays, [2000]);
  }
});

test('a transient outage followed by newer CI evidence prevents any rerun', async () => {
  const h = harness({ '/actions/runs/100': { ...ci, run_attempt: 2 } });
  let reads = 0;
  await assert.rejects(resumeBrowserGate({
    repository, token: 'test-only', event: { workflow_run: { id: 200 } },
    request: async (url, options) => url.endsWith('/actions/runs/100') && ++reads === 1
      ? new Response('', { status: 503 }) : h.request(url, options),
    sleep: async () => {},
  }), /CI_RESUME_RUN_CHANGED/);
  assert.equal(reads, 2);
  assert.deepEqual(h.posts, []);
});
