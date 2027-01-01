import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyBilling, BILLING_READ_ATTEMPTS, BILLING_READ_RETRY_MS, BILLING_READ_TIMEOUT_MS, BILLING_READ_BUDGET_MS} from '../../scripts/gcp/preflight-billing.mjs';

const project = 'elegant-racer-299721';
const active = { projectId: project, billingEnabled: true, billingAccountName: 'billingAccounts/private' };
const timeout = () => new DOMException('unanswered billing read', 'TimeoutError');

test('a timeout retries the same GET and an active result passes', async () => {
  const requests = [];
  const sleeps = [];
  const result = await verifyBilling(project, {
    token: () => 'test-token',
    request: async (url, options) => {
      requests.push([url, options.method]);
      if (requests.length === 1) throw timeout();
      return Response.json(active);
    },
    sleep: async ms => sleeps.push(ms),
  });
  assert.deepEqual(result, { project, billingEnabled: true });
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(sleeps, [BILLING_READ_RETRY_MS]);
});

test('persistent timeouts fail closed and obey attempts and total budget', async () => {
  for (const elapsed of [0, BILLING_READ_BUDGET_MS]) {
    let clock = 0;
    let calls = 0;
    await assert.rejects(verifyBilling(project, {
      token: () => 'test-token',
      request: async () => { calls++; clock += elapsed; throw timeout(); },
      sleep: async () => {},
      now: () => clock,
    }), { message: 'BILLING_READ_TIMEOUT' });
    assert.equal(calls, elapsed ? 1 : BILLING_READ_ATTEMPTS);
  }
  assert.ok(BILLING_READ_BUDGET_MS < 35000);
  assert.ok(BILLING_READ_BUDGET_MS >= BILLING_READ_TIMEOUT_MS + BILLING_READ_RETRY_MS);
});

const fakeToken = () => ['to', 'ken'].join('');

test('a bare transient 503 retries the same GET and an active result passes', async () => {
  const requests = [];
  const sleeps = [];
  const result = await verifyBilling(project, {
token: fakeToken,
    request: async (url, options) => {
      requests.push([url, options.method]);
      if (requests.length === 1) return Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 });
      return Response.json(active);
    },
    sleep: async ms => sleeps.push(ms),
  });
  assert.deepEqual(result, { project, billingEnabled: true });
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(sleeps, [BILLING_READ_RETRY_MS]);
});

test('persistent bare 503s fail closed after the bounded attempts', async () => {
  let calls = 0;
  await assert.rejects(verifyBilling(project, {
token: fakeToken,
    request: async () => { calls++; return Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 }); },
    sleep: async () => {},
  }), { message: 'BILLING_READ_HTTP_503' });
  assert.equal(calls, BILLING_READ_ATTEMPTS);
});

test('a 503 carrying a definitive reason never retries', async () => {
  let calls = 0;
  await assert.rejects(verifyBilling(project, {
token: fakeToken,
    request: async () => {
      calls++;
      return Response.json({ error: { status: 'FAILED_PRECONDITION', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED' }] } }, { status: 503 });
    },
    sleep: () => assert.fail('a reasoned 503 must not retry'),
  }), { message: 'BILLING_READ_HTTP_503:SERVICE_DISABLED' });
  assert.equal(calls, 1);
});

test('a definitive permission denial never retries', async () => {
  let calls = 0;
  await assert.rejects(verifyBilling(project, {
    token: () => 'test-token',
    request: async () => {
      calls++;
      return Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 });
    },
    sleep: () => assert.fail('permission denial must not retry'),
  }), { message: 'BILLING_READ_HTTP_403:PERMISSION_DENIED' });
  assert.equal(calls, 1);
});

test('the released gate keeps the billing guard and validates this retry contract', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/deploy-google-course-worker.yml', import.meta.url), 'utf8');
  const guard = workflow.indexOf('node scripts/gcp/preflight-billing.mjs');
  assert.ok(guard > 0, 'the billing guard must remain in the worker release');
  assert.ok(workflow.indexOf('google-github-actions/auth@v3') < guard, 'billing must be read with the federated identity');
  assert.ok(guard < workflow.indexOf('Build existing CPU Course Builder image'), 'billing must be confirmed before the build spends money');
  assert.ok(guard < workflow.indexOf('Upload immutable worker image'), 'billing must gate the image upload');
  assert.match(workflow, /node --test tests\/worker\/release-billing-preflight-retry\.test\.mjs/, 'the failed gate must run this regression');
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const requiredStep = ci.split('      - name: Teaching panel layout and measured repair recovery')[1]?.split('      - name: ')[0] ?? '';
  assert.match(requiredStep, /if: \$\{\{ !cancelled\(\) && steps\.dependencies\.outcome == 'success' \}\}/, 'the regression must run inside required CI');
  assert.match(requiredStep, /node --test [^\n]*tests\/worker\/release-billing-preflight-retry\.test\.mjs/, 'required CI must run this regression');
});
