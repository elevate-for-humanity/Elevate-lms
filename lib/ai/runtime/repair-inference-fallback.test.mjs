import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyOwnedModelFailure,
  repairFallbackProviders,
  runRepairInferenceWithFallback,
} from './repair-inference-fallback.mjs';

const ENV = { AI_PROVIDER_ORDER: 'elevate,cloudflare,groq,openai' };

test('chain: AI_PROVIDER_ORDER minus the owned primary, in order', () => {
  assert.deepEqual(repairFallbackProviders(ENV), ['cloudflare', 'groq', 'openai']);
  assert.deepEqual(repairFallbackProviders({}), ['cloudflare', 'groq', 'gemini', 'google', 'anthropic', 'azure', 'openai']);
});

test('classification: not-ready probe verdicts engage; transient verdicts do not', () => {
  for (const status of ['not_configured', 'authentication_failed', 'model_unavailable', 'invalid_endpoint', 'trusted_endpoint_required', 'google_endpoint_required']) {
    assert.equal(classifyOwnedModelFailure({ verified: false, status }).engage, true, status);
  }
  assert.equal(classifyOwnedModelFailure({ verified: false, status: 'request_failed' }).engage, false);
  assert.equal(classifyOwnedModelFailure({ verified: false, status: 'model_unavailable', httpStatus: 503 }).engage, true);
  assert.equal(classifyOwnedModelFailure(Error('PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY')).engage, true);
  assert.equal(classifyOwnedModelFailure({ error: 'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE', reason: 'deadline_exhausted' }).engage, false);
  assert.equal(classifyOwnedModelFailure({ error: 'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE', reason: 'transient_retries_exhausted' }).engage, true);
});

test('fallback completes the inference call when the owned model is not ready, and the engagement is recorded', async () => {
  const records = [];
  const calls = [];
  const result = await runRepairInferenceWithFallback({
    env: ENV,
    isAvailable: (provider) => provider !== 'groq',
    record: async (entry) => { records.push(entry); },
    attempt: async (provider) => {
      calls.push(provider);
      if (provider === 'elevate') throw Error('PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY');
      return { content: `served by ${provider}`, provider };
    },
  });
  assert.equal(result.providerUsed, 'cloudflare');
  assert.equal(result.fallbackEngaged, true);
  assert.equal(result.value.content, 'served by cloudflare');
  assert.deepEqual(calls, ['elevate', 'cloudflare']);
  // The engagement record names the provider used, before and after.
  assert.deepEqual(records.map((r) => [r.event, r.provider, r.phase]), [
    ['inference-fallback', 'cloudflare', 'engaged'],
    ['inference-fallback', 'cloudflare', 'completed'],
  ]);
  assert.equal(records[0].from, 'elevate');
  assert.equal(records[0].kind, 'not-ready');
});

test('fallback engages when the owned retry budget is exhausted', async () => {
  const exhausted = Object.assign(Error('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE'), { reason: 'transient_retries_exhausted' });
  const result = await runRepairInferenceWithFallback({
    env: ENV,
    primaryError: exhausted,
    isAvailable: () => true,
    record: async () => undefined,
    attempt: async (provider) => ({ content: 'ok', provider }),
  });
  assert.equal(result.fallbackEngaged, true);
  assert.equal(result.classification.kind, 'retries-exhausted');
  assert.equal(result.providerUsed, 'cloudflare');
});

test('transient owned-model failure does NOT engage a fallback (deferral owns it)', async () => {
  const calls = [];
  await assert.rejects(
    runRepairInferenceWithFallback({
      env: ENV,
      isAvailable: () => true,
      record: async () => undefined,
      attempt: async (provider) => { calls.push(provider); throw Error('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE'); },
    }),
    /PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE/,
  );
  assert.deepEqual(calls, ['elevate']);
});

test('when every fallback fails the primary error propagates with the attempts recorded', async () => {
  const records = [];
  const error = await runRepairInferenceWithFallback({
    env: ENV,
    isAvailable: () => true,
    record: async (entry) => { records.push(entry); },
    attempt: async (provider) => { throw Error(provider === 'elevate' ? 'OWNED_MODEL_NOT_READY: not_configured' : `${provider} down`); },
  }).catch((caught) => caught);
  assert.match(error.message, /OWNED_MODEL_NOT_READY/);
  assert.deepEqual(error.fallbackAttempts.map((a) => a.provider), ['elevate', 'cloudflare', 'groq', 'openai']);
  assert.equal(records.at(-1).phase, 'exhausted');
});

test('healthy owned model: no fallback, no record', async () => {
  const records = [];
  const result = await runRepairInferenceWithFallback({
    env: ENV,
    isAvailable: () => true,
    record: async (entry) => { records.push(entry); },
    attempt: async (provider) => ({ content: 'owned', provider }),
  });
  assert.equal(result.providerUsed, 'elevate');
  assert.equal(result.fallbackEngaged, false);
  assert.deepEqual(records, []);
});
