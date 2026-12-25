import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probeOwnedModel } from '../lib/ai/providers/owned-model-health.mjs';

const env = { ELEVATE_LLM_CPU_URL: 'https://fixture.run.app', ELEVATE_LLM_CPU_SECRET: 'stale-fixture-token' };
const healthy = () => Response.json({ data: [{ id: 'elevate-admin-runtime' }] });
const invoke = (request, options = {}) =>
  probeOwnedModel({ env, request, timeoutMs: 250, recoverTransient: true, ...options });

test('an authentication failure heals from the refreshed bearer and retries once', async () => {
  const seenAuth = [];
  const result = await invoke(
    async (url, options) => {
      seenAuth.push(options.headers.Authorization);
      return options.headers.Authorization === 'Bearer fresh-fixture-token'
        ? healthy()
        : new Response(null, { status: 401 });
    },
    { refreshToken: async () => 'fresh-fixture-token' },
  );
  assert.equal(result.verified, true);
  assert.equal(result.healedAuth, true);
  assert.deepEqual(seenAuth, ['Bearer stale-fixture-token', 'Bearer fresh-fixture-token']);
  assert.doesNotMatch(JSON.stringify(result), /fresh-fixture-token|stale-fixture-token/);
});

test('a refreshed bearer identical to the current one does not retry', async () => {
  let calls = 0;
  const result = await invoke(
    async () => { calls++; return new Response(null, { status: 403 }); },
    { refreshToken: async () => 'stale-fixture-token' },
  );
  assert.equal(result.verified, false);
  assert.equal(result.status, 'authentication_failed');
  assert.equal(calls, 1);
});

test('a failed refresh leaves the original refusal untouched', async () => {
  let calls = 0;
  const result = await invoke(
    async () => { calls++; return new Response(null, { status: 401 }); },
    { refreshToken: async () => null },
  );
  assert.equal(result.verified, false);
  assert.equal(result.status, 'authentication_failed');
  assert.equal(result.healedAuth, undefined);
  assert.equal(calls, 1);
});

test('without a refresher or a Cloud Run runtime, authentication failure stays single-attempt', async () => {
  let calls = 0;
  const result = await invoke(async () => { calls++; return new Response(null, { status: 401 }); });
  assert.equal(result.verified, false);
  assert.equal(result.status, 'authentication_failed');
  assert.equal(calls, 1);
});
