import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OWNED_MODEL_LANES,
  resolveOwnedModelConnection,
  resolveOwnedModelLaneConnection,
} from './owned-model-config.mjs';

const env = {
  ELEVATE_LLM_CPU_URL: 'https://cpu.example.com',
  ELEVATE_LLM_CPU_SECRET: 'cpu-secret',
  ELEVATE_LLM_GPU_URL: 'https://gpu.example.com',
  ELEVATE_LLM_GPU_SECRET: 'gpu-secret',
  PARIS_GPU_ENABLED: 'true',
  PARIS_INFERENCE_TIER: 'cpu',
};

test('the house-operations lane is named and distinct from the customer lane', () => {
  assert.equal(OWNED_MODEL_LANES.HOUSE_OPERATIONS, 'house-operations');
  assert.equal(OWNED_MODEL_LANES.CUSTOMER, 'customer');
});

test('lane resolution names the lane and changes nothing about the endpoint chosen', () => {
  const houseGpu = resolveOwnedModelLaneConnection(env, { lane: OWNED_MODEL_LANES.HOUSE_OPERATIONS, tier: 'gpu' });
  const bareGpu = resolveOwnedModelConnection(env, { tier: 'gpu' });
  assert.equal(houseGpu.lane, 'house-operations');
  assert.equal(houseGpu.tier, bareGpu.tier);
  assert.equal(houseGpu.base, bareGpu.base);

  const houseDefault = resolveOwnedModelLaneConnection(env, { lane: OWNED_MODEL_LANES.HOUSE_OPERATIONS });
  const bareDefault = resolveOwnedModelConnection(env);
  assert.equal(houseDefault.lane, 'house-operations');
  assert.equal(houseDefault.tier, bareDefault.tier);
  assert.equal(houseDefault.base, bareDefault.base);
});

test('an unnamed or customer resolution is the customer lane — the crew must opt into its own name', () => {
  assert.equal(resolveOwnedModelLaneConnection(env, {}).lane, 'customer');
  assert.equal(resolveOwnedModelLaneConnection(env, { lane: 'customer' }).lane, 'customer');
});
