import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OWNED_MODEL_POOLS,
  currentOwnedModelPool,
  normalizeOwnedModelPool,
  resolveOwnedModelConnection,
  resolveOwnedModelLaneConnection,
  runWithOwnedModelPool,
} from './owned-model-config.mjs';

const baseEnv = {
  ELEVATE_LLM_CPU_URL: 'https://cpu.example.com',
  ELEVATE_LLM_CPU_SECRET: 'cpu-secret',
  ELEVATE_LLM_GPU_URL: 'https://gpu.example.com',
  ELEVATE_LLM_GPU_SECRET: 'gpu-secret',
  PARIS_GPU_ENABLED: 'true',
  PARIS_INFERENCE_TIER: 'cpu',
};

const pooledEnv = {
  ...baseEnv,
  ELEVATE_LLM_CUSTOMER_CPU_URL: 'https://customer.example.com',
  ELEVATE_LLM_BUILD_CPU_URL: 'https://build.example.com',
};

test('pool names are the three families and nothing else', () => {
  assert.equal(OWNED_MODEL_POOLS.HOUSE, 'house');
  assert.equal(OWNED_MODEL_POOLS.CUSTOMER, 'customer');
  assert.equal(OWNED_MODEL_POOLS.BUILD, 'build');
  assert.equal(normalizeOwnedModelPool('house'), 'house');
  assert.equal(normalizeOwnedModelPool('gpu'), null);
  assert.equal(normalizeOwnedModelPool(''), null);
  assert.equal(normalizeOwnedModelPool(undefined), null);
});

test('no pool requested: the legacy result shape is byte-identical in keys', () => {
  const bare = resolveOwnedModelConnection(baseEnv, { tier: 'cpu' });
  assert.deepEqual(Object.keys(bare).sort(), ['base', 'configured', 'fellBack', 'requestedTier', 'tier', 'token']);
  const bareDefault = resolveOwnedModelConnection(baseEnv);
  assert.deepEqual(Object.keys(bareDefault).sort(), ['base', 'configured', 'tier', 'token']);
});

test('a configured pool serves its own endpoint with honest markers', () => {
  const customer = resolveOwnedModelConnection(pooledEnv, { pool: 'customer' });
  assert.equal(customer.base, 'https://customer.example.com');
  assert.equal(customer.tier, 'cpu');
  assert.equal(customer.pool, 'customer');
  assert.equal(customer.requestedPool, 'customer');
  assert.equal(customer.poolFellBack, false);
  assert.equal(customer.token, 'cpu-secret');

  const build = resolveOwnedModelConnection(pooledEnv, { tier: 'cpu', pool: 'build' });
  assert.equal(build.base, 'https://build.example.com');
  assert.equal(build.pool, 'build');
  assert.equal(build.requestedTier, 'cpu');
  assert.equal(build.fellBack, false);
});

test('a pool-specific secret wins over the shared CPU secret', () => {
  const env = { ...pooledEnv, ELEVATE_LLM_CUSTOMER_CPU_SECRET: 'customer-secret' };
  assert.equal(resolveOwnedModelConnection(env, { pool: 'customer' }).token, 'customer-secret');
});

test('an unconfigured pool falls back to the house endpoint and says so', () => {
  const customer = resolveOwnedModelConnection(baseEnv, { pool: 'customer' });
  assert.equal(customer.base, 'https://cpu.example.com');
  assert.equal(customer.pool, 'house');
  assert.equal(customer.requestedPool, 'customer');
  assert.equal(customer.poolFellBack, true);

  const build = resolveOwnedModelConnection(baseEnv, { pool: 'build' });
  assert.equal(build.pool, 'house');
  assert.equal(build.poolFellBack, true);
});

test('a house request on the legacy endpoint is home, not fallen back', () => {
  const house = resolveOwnedModelConnection(baseEnv, { pool: 'house' });
  assert.equal(house.base, 'https://cpu.example.com');
  assert.equal(house.pool, 'house');
  assert.equal(house.poolFellBack, false);
});

test('a house pool URL, when configured, is used for house requests', () => {
  const env = { ...baseEnv, ELEVATE_LLM_HOUSE_CPU_URL: 'https://house.example.com' };
  const house = resolveOwnedModelConnection(env, { pool: 'house' });
  assert.equal(house.base, 'https://house.example.com');
  assert.equal(house.poolFellBack, false);
});

test('a GPU serving answers a pool request with the shared GPU pool', () => {
  const served = resolveOwnedModelConnection(pooledEnv, { tier: 'gpu', pool: 'customer' });
  assert.equal(served.tier, 'gpu');
  assert.equal(served.base, 'https://gpu.example.com');
  assert.equal(served.pool, 'gpu');
  assert.equal(served.poolFellBack, false);
});

test('a retired-host pool URL is rejected and falls back honestly', () => {
  const env = { ...baseEnv, ELEVATE_LLM_CUSTOMER_CPU_URL: 'https://x.code.run' };
  const served = resolveOwnedModelConnection(env, { pool: 'customer' });
  assert.equal(served.base, 'https://cpu.example.com');
  assert.equal(served.poolFellBack, true);
});

test('lanes map to their family pools', () => {
  const house = resolveOwnedModelLaneConnection(pooledEnv, { lane: 'house-operations' });
  assert.equal(house.lane, 'house-operations');
  assert.equal(house.pool, 'house');
  const build = resolveOwnedModelLaneConnection(pooledEnv, { lane: 'build' });
  assert.equal(build.lane, 'build');
  assert.equal(build.pool, 'build');
  assert.equal(build.base, 'https://build.example.com');
  const customer = resolveOwnedModelLaneConnection(pooledEnv, {});
  assert.equal(customer.lane, 'customer');
  assert.equal(customer.pool, 'customer');
});

test('the ambient pool context nests, restores, and ignores unknown pools', async () => {
  assert.equal(currentOwnedModelPool(), null);
  const seen = await runWithOwnedModelPool('build', async () => {
    const outer = currentOwnedModelPool();
    const inner = await runWithOwnedModelPool('customer', async () => currentOwnedModelPool());
    return { outer, inner, after: currentOwnedModelPool() };
  });
  assert.deepEqual(seen, { outer: 'build', inner: 'customer', after: 'build' });
  assert.equal(currentOwnedModelPool(), null);
  const passthrough = await runWithOwnedModelPool('nope', async () => currentOwnedModelPool());
  assert.equal(passthrough, null);
});
