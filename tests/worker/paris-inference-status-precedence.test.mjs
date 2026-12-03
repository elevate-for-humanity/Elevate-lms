import test from 'node:test';
import assert from 'node:assert/strict';
import {retryRepairInference} from '../../lib/devstudio/repair-inference-retry.mjs';

function fixture() {
  let time = 0;
  const waits = [];
  return {waits, options: {timeoutMs: 210000, now: () => time,
    sleep: async ms => { waits.push(ms); time += ms; }}};
}
const circuit = 'Circuit "ai:elevate" is open. Retry after 30s.';

test('owned authorization statuses cannot be overridden by circuit text in the response body', async () => {
  for (const status of [401, 403]) {
    const {waits, options} = fixture();
    const error = Error(`Configured AI provider "elevate" failed; repair that provider before retrying: Elevate LLM worker HTTP ${status}: ${circuit}`);
    let calls = 0;
    await assert.rejects(retryRepairInference(async () => { if (++calls === 1) throw error; return 'unexpected'; }, options), actual => actual === error);
    assert.equal(calls, 1);
    assert.deepEqual(waits, []);
  }
});

test('other nonretryable owned statuses cannot be overridden by response body circuit text', async () => {
  for (const status of [400, 404, 500]) {
    const {waits, options} = fixture();
    const error = Error(`Elevate LLM worker HTTP ${status}: ${circuit}`);
    let calls = 0;
    await assert.rejects(retryRepairInference(async () => { if (++calls === 1) throw error; return 'unexpected'; }, options), actual => actual === error);
    assert.equal(calls, 1);
    assert.deepEqual(waits, []);
  }
});

test('actual circuit cooldown and retryable owned statuses retain bounded retries', async () => {
  for (const [message, delay] of [[circuit, 30000], ['Elevate LLM worker HTTP 429: request failed', 5000], ['Elevate LLM worker HTTP 502: request failed', 5000], ['Elevate LLM worker HTTP 503: request failed', 5000]]) {
    const {waits, options} = fixture();
    let calls = 0;
    assert.equal(await retryRepairInference(async () => { if (++calls === 1) throw Error(message); return 'recovered'; }, options), 'recovered');
    assert.equal(calls, 2);
    assert.deepEqual(waits, [delay]);
  }
});

test('owned 408 and 504 remain unconfirmed and are never repeated', async () => {
  for (const status of [408, 504]) {
    const {waits, options} = fixture();
    let calls = 0;
    await assert.rejects(retryRepairInference(async () => { calls++; throw Error(`Elevate LLM worker HTTP ${status}: ${circuit}`); }, options), {message: 'PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE', reason: 'upstream_request_unconfirmed'});
    assert.equal(calls, 1);
    assert.deepEqual(waits, []);
  }
});
