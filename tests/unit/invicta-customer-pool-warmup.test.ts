// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  createCustomerPoolWarmer,
  CUSTOMER_POOL_WARM_FAILURE_BACKOFF_MS,
  CUSTOMER_POOL_WARM_HOLD_MS,
  CUSTOMER_POOL_WARM_MODEL,
  type CustomerPoolConnection,
  type CustomerPoolWarmerDeps,
} from '@/lib/invicta/customer-pool-warmup';

/**
 * Warm-on-arrival (owner ruling, Dec 29, 2026): the Invicta customer
 * pool stays scale-to-zero ($0 added warm spend) and an arrival
 * starts its warm in the background. These tests pin the contract:
 * only the customer's own configured CPU pool is ever warmed, the
 * warm is a readiness poll plus one REAL 1-token generation (never a
 * bare ping), arrivals coalesce, and a warm can never throw into a
 * customer's request.
 */

interface RecordedCall {
  url: string;
  init: RequestInit;
}

function fakeResponse(init: {
  ok: boolean;
  status?: number;
  json?: unknown;
}): Response {
  return {
    ok: init.ok,
    status: init.status ?? (init.ok ? 200 : 503),
    json: async () => init.json ?? {},
    body: { cancel: async () => undefined },
  } as unknown as Response;
}

function harness(
  connection: CustomerPoolConnection,
  onRequest: (call: RecordedCall, count: number) => Response,
) {
  let clock = 0;
  const calls: RecordedCall[] = [];
  const deps: CustomerPoolWarmerDeps = {
    resolveConnection: () => connection,
    headersFor: async () => ({ Authorization: 'Bearer test' }),
    request: async (url, init) => {
      const call = { url, init };
      calls.push(call);
      return onRequest(call, calls.length);
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  };
  return {
    warmer: createCustomerPoolWarmer(deps),
    calls,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const CUSTOMER_CONNECTION: CustomerPoolConnection = {
  base: 'https://elevate-owned-cpu-llm-customer-x.run.app',
  token: 'worker-token',
  tier: 'cpu',
  pool: 'customer',
  configured: true,
};

const READY_MODELS = { data: [{ id: CUSTOMER_POOL_WARM_MODEL }] };

test('an unconfigured customer pool (house fallback) is never warmed', async () => {
  const { warmer, calls } = harness(
    { base: 'https://house.run.app', token: 't', tier: 'cpu', pool: 'house', configured: true },
    () => fakeResponse({ ok: true, json: READY_MODELS }),
  );
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.equal(calls.length, 0);
});

test('a GPU resolution is never warmed on arrival', async () => {
  const { warmer, calls } = harness(
    { base: 'https://gpu.run.app', token: 't', tier: 'gpu', pool: 'gpu', configured: true },
    () => fakeResponse({ ok: true, json: READY_MODELS }),
  );
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.equal(calls.length, 0);
});

test('a cold pool is warmed by a readiness poll plus one real 1-token generation', async () => {
  let modelsProbes = 0;
  const { warmer, calls } = harness(CUSTOMER_CONNECTION, (call) => {
    if (call.url.endsWith('/v1/models')) {
      modelsProbes += 1;
      return modelsProbes < 3
        ? fakeResponse({ ok: false, status: 503 })
        : fakeResponse({ ok: true, json: READY_MODELS });
    }
    return fakeResponse({ ok: true, json: { choices: [{ message: { content: 'k' } }] } });
  });
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.equal(modelsProbes, 3);
  const generations = calls.filter((call) => call.url.endsWith('/v1/chat/completions'));
  assert.equal(generations.length, 1);
  const body = JSON.parse(String(generations[0].init.body)) as {
    model: string;
    max_tokens: number;
  };
  assert.equal(body.model, CUSTOMER_POOL_WARM_MODEL);
  assert.equal(body.max_tokens, 1);
});

test('arrivals coalesce: concurrent arrivals share one warm, and the hold window suppresses re-warms', async () => {
  const { warmer, calls, advance } = harness(CUSTOMER_CONNECTION, (call) =>
    call.url.endsWith('/v1/models')
      ? fakeResponse({ ok: true, json: READY_MODELS })
      : fakeResponse({ ok: true, json: {} }),
  );
  warmer.warmOnArrival();
  warmer.warmOnArrival();
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.equal(calls.length, 2); // one models probe + one generation
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.equal(calls.length, 2); // hold window: still warm, no new warm
  advance(CUSTOMER_POOL_WARM_HOLD_MS + 1);
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.equal(calls.length, 4); // window passed: a fresh arrival re-warms
});

test('a pool that never becomes ready spends the budget, never generates, and backs off', async () => {
  const { warmer, calls, advance } = harness(CUSTOMER_CONNECTION, () =>
    fakeResponse({ ok: false, status: 503 }),
  );
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.ok(calls.length > 10); // it genuinely polled, for minutes of clock
  assert.equal(
    calls.filter((call) => call.url.endsWith('/v1/chat/completions')).length,
    0,
  );
  const spent = calls.length;
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.equal(calls.length, spent); // failure backoff: no stampede
  advance(CUSTOMER_POOL_WARM_FAILURE_BACKOFF_MS + 1);
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.ok(calls.length > spent); // the next arrival after backoff retries
});

test('a readiness answer that does not list the served model does not count as warm', async () => {
  const { warmer, calls } = harness(CUSTOMER_CONNECTION, (call) =>
    call.url.endsWith('/v1/models')
      ? fakeResponse({ ok: true, json: { data: [{ id: 'some-other-model' }] } })
      : fakeResponse({ ok: true, json: {} }),
  );
  warmer.warmOnArrival();
  await warmer.whenIdle();
  assert.equal(
    calls.filter((call) => call.url.endsWith('/v1/chat/completions')).length,
    0,
  );
});
