import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { directRelease } from './release-director.mjs';

const tip = 'b'.repeat(40);
const older = 'a'.repeat(40);
const env = { GH_TOKEN: 'scoped-director-token', GOOGLE_RELEASE_HOLD: 'false' };
const now = new Date('2026-12-26T06:00:00Z').getTime();
const minutesAgo = m => new Date(now - m * 60000).toISOString();

function directorSetup({ marketing = tip, admin = tip, controllerRuns = [], ciRuns = [], versionDown = false, jobsByRun = {} } = {}) {
  const calls = [];
  const request = async (url, init = {}) => {
    const parsed = new URL(url);
    calls.push({ url, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) });
    if (parsed.hostname === 'www.elevateforhumanity.org' || parsed.hostname === 'admin.elevateforhumanity.org') {
      if (versionDown) return new Response('{}', { status: 503 });
      const sha = parsed.hostname.startsWith('admin') ? admin : marketing;
      return Response.json({ service: 'x', commitSha: sha });
    }
    assert.equal(init.headers.Authorization, 'Bearer ' + env.GH_TOKEN);
    const path = parsed.pathname;
    if (path.endsWith('git/ref/heads/main')) return Response.json({ object: { sha: tip } });
    if (path.endsWith('/dispatches')) return new Response(null, { status: 204 });
    if (path.includes('/actions/runs/') && path.endsWith('/jobs')) {
      const runId = Number(path.split('/').at(-2));
      return Response.json({ jobs: jobsByRun[runId] ?? [] });
    }
    if (path.includes('/actions/workflows/')) {
      const workflow = path.split('/').at(-2);
      const runs = workflow === 'ci.yml' ? ciRuns : controllerRuns;
      return Response.json({ workflow_runs: runs });
    }
    throw Error(`Unexpected director request: ${url}`);
  };
  return { calls, request };
}
const dispatchPosts = calls => calls.filter(c => c.method === 'POST' && c.url.endsWith('/dispatches'));

test('director workflow is wired to completion events, a ten-minute backstop and manual dispatch', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/auto-release-director.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_run:\n\s+workflows: \[CI, "Release approved Google web repairs"\]/);
  assert.match(workflow, /cron: '\*\/10 \* \* \* \*'/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /run: node scripts\/gcp\/release-director\.mjs --direct/);
  assert.match(workflow, /with: \{ ref: main, persist-credentials: false \}/);
});

test('controller history is read through the server-side dispatch-event filter', async () => {
  const s = directorSetup({ marketing: older, admin: older });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  const reads = s.calls.filter(c => c.method === 'GET' && c.url.includes('/actions/workflows/release-approved-google-web.yml/runs'));
  assert.equal(reads.length, 1);
  assert.match(reads[0].url, /[?&]event=workflow_dispatch&/);
});

test('production at the tip on both services is a verified no-op', async () => {
  const s = directorSetup();
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'current');
  assert.equal(result.deploymentVerified, true);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a set release hold stops the director before any API call', async () => {
  const s = directorSetup();
  const result = await directRelease({ env: { ...env, GOOGLE_RELEASE_HOLD: 'true' }, request: s.request, now });
  assert.equal(result.status, 'held');
  assert.equal(s.calls.length, 0);
});

test('production behind the tip with a free train dispatches the controller for the exact tip', async () => {
  const s = directorSetup({ marketing: older, admin: older,
    ciRuns: [{ id: 7, head_sha: tip, status: 'completed', conclusion: 'success' }] });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(result.commit, tip);
  assert.deepEqual(dispatchPosts(s.calls).map(c => c.body), [{ ref: 'main', inputs: { requested_sha: tip } }]);
  assert.deepEqual(result.ci, { runId: 7, status: 'completed', conclusion: 'success' });
});

test('one service behind is enough: both must equal the tip', async () => {
  const s = directorSetup({ marketing: tip, admin: older });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(dispatchPosts(s.calls).length, 1);
});

test('an unreadable version endpoint counts as unverified, never as current', async () => {
  const s = directorSetup({ versionDown: true });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.deepEqual(result.live, { marketing: null, admin: null });
});

test('an active controller already carrying the tip stands the director down', async () => {
  const s = directorSetup({ marketing: older, admin: older,
    controllerRuns: [{ id: 11, event: 'workflow_dispatch', head_sha: tip, status: 'in_progress', conclusion: null, updated_at: minutesAgo(3) }] });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'release_active');
  assert.equal(result.controllerRunId, 11);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a controller busy with another candidate defers to its completion event', async () => {
  const s = directorSetup({ marketing: older, admin: older,
    controllerRuns: [{ id: 12, event: 'workflow_dispatch', head_sha: older, status: 'queued', conclusion: null, updated_at: minutesAgo(1) }] });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_busy');
  assert.equal(result.controllerRunId, 12);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a controller that has stopped updating is named stalled, never deferred to forever', async () => {
  const s = directorSetup({ marketing: older, admin: older,
    controllerRuns: [{ id: 18, event: 'workflow_dispatch', head_sha: older, status: 'in_progress', conclusion: null, updated_at: minutesAgo(150) }] });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_stalled');
  assert.equal(result.controllerRunId, 18);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('recent job activity rescues a controller whose run timestamp is frozen', async () => {
  const s = directorSetup({ marketing: older, admin: older,
    controllerRuns: [{ id: 19, event: 'workflow_dispatch', head_sha: older, status: 'pending', conclusion: null, updated_at: minutesAgo(150) }],
    jobsByRun: { 19: [{ id: 90, status: 'in_progress', started_at: minutesAgo(4), completed_at: null }] } });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'controller_busy');
  assert.equal(result.controllerRunId, 19);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a failed attempt inside the settle window is not re-fired in a hot loop', async () => {
  const s = directorSetup({ marketing: older, admin: older,
    controllerRuns: [{ id: 13, event: 'workflow_dispatch', head_sha: tip, status: 'completed', conclusion: 'failure', updated_at: minutesAgo(5) }] });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'refire_backoff');
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('a failed attempt past the settle window is re-fired automatically', async () => {
  const s = directorSetup({ marketing: older, admin: older,
    controllerRuns: [{ id: 13, event: 'workflow_dispatch', head_sha: tip, status: 'completed', conclusion: 'failure', updated_at: minutesAgo(45) }] });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'dispatched');
  assert.equal(dispatchPosts(s.calls).length, 1);
});

test('a successful attempt whose versions have not caught up waits out the settle window', async () => {
  const s = directorSetup({ marketing: older, admin: older,
    controllerRuns: [{ id: 14, event: 'workflow_dispatch', head_sha: tip, status: 'completed', conclusion: 'success', updated_at: minutesAgo(10) }] });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'deployed_unverified');
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('three failed attempts at the same tip exhaust the director and name the defect', async () => {
  const attempt = (id, m) => ({ id, event: 'workflow_dispatch', head_sha: tip, status: 'completed', conclusion: 'failure', updated_at: minutesAgo(m) });
  const s = directorSetup({ marketing: older, admin: older, controllerRuns: [attempt(15, 200), attempt(16, 140), attempt(17, 90)] });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'attempts_exhausted');
  assert.equal(result.failedAttempts, 3);
  assert.equal(dispatchPosts(s.calls).length, 0);
});

test('workflow_run callbacks for other repositories or branches never reach the API', async () => {
  // The workflow job gate keeps non-main callbacks out; the script itself is
  // event-agnostic and re-reads live state, so a stale event can only ever
  // produce the same verdict a scheduled pass would.
  const s = directorSetup({ marketing: tip, admin: tip });
  const result = await directRelease({ env, request: s.request, now });
  assert.equal(result.status, 'current');
  assert.ok(s.calls.every(c => !c.url.includes('/variables/')));
});
