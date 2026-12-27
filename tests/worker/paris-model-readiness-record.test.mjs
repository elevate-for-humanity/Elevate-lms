import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  OWNED_MODEL_GPU_PROVIDER,
  OWNED_MODEL_PROVIDER,
  OWNED_MODEL_READINESS_OPERATION,
  modelReadinessObservation,
} from '../../lib/ai/runtime/model-readiness.mjs';

// Owned-model readiness recording (owner order, Dec 24, 2026: "If it
// doesn't have a record, it needs a record"). The owned-model path was
// proven working from cold (verify-owned-cpu-access run 51564680999)
// while every reader still reported "successful model synchronization
// recorded: none" — because probeOwnedModel's verdict was never
// persisted. This contract pins:
//   (a) the pure mapping from a real probe verdict to the
//       paris_runtime_events observation (success -> completed with no
//       error; failure -> failed with the probe's own status preserved
//       as the error, so failure classification derives from truth);
//   (b) the writer is wired at exactly the two execution gates — the
//       tick admission check and the worker resume check — and at none
//       of the recovery preflights, so a readiness row means a gate
//       decided on that verdict;
//   (c) the recording can never fabricate: no code path in the mapper
//       or the wiring invents a verified verdict.

const repair = readFileSync(new URL('../../lib/ai/runtime/code-repair.ts', import.meta.url), 'utf8');

test('a verified probe maps to a completed observation with no error', () => {
  const obs = modelReadinessObservation({ verified: true, status: 'reachable' }, 1234.4);
  assert.equal(obs.operation, OWNED_MODEL_READINESS_OPERATION);
  assert.equal(obs.kind, 'command');
  assert.equal(obs.status, 'completed');
  assert.equal(obs.provider, OWNED_MODEL_PROVIDER);
  assert.equal(obs.durationMs, 1234);
  assert.equal('error' in obs, false);
});

test('a failed probe maps to failed with the probe status preserved as the error', () => {
  for (const status of ['authentication_failed', 'model_unavailable', 'not_configured', 'request_failed']) {
    const obs = modelReadinessObservation({ verified: false, status }, 50);
    assert.equal(obs.status, 'failed');
    assert.equal(obs.error, status);
  }
});

test('a missing or malformed verdict never maps to success', () => {
  for (const health of [null, undefined, {}, { verified: false }]) {
    const obs = modelReadinessObservation(health, Number.NaN);
    assert.equal(obs.status, 'failed');
    assert.equal(obs.error, 'request_failed');
    assert.equal(obs.durationMs, 0);
  }
  // An unverified verdict with its own status keeps that status — the
  // record states the real reason, never a generic substitute.
  const obs = modelReadinessObservation({ verified: false, status: 'model_unavailable' }, 10);
  assert.equal(obs.status, 'failed');
  assert.equal(obs.error, 'model_unavailable');
});

test('a claim-time self-heal records as the plain completed verdict it produced', () => {
  const obs = modelReadinessObservation({ verified: true, status: 'reachable', healedAuth: true }, 900);
  assert.equal(obs.status, 'completed');
  assert.equal('error' in obs, false);
});

test('the writer is wired at the two execution gates and nowhere else', () => {
  const sites = repair.match(/await recordModelReadiness\(health,probeStartedAt\);/g) ?? [];
  assert.equal(sites.length, 2);
  // Tick admission gate: the recording lands between the probe and the
  // OWNED_MODEL_READINESS_UNVERIFIED refusal.
  assert.match(repair, /await recordModelReadiness\(health,probeStartedAt\);\s+if\(!health\.verified\)return \{enabled:true,dispatched:0,awaitingProvider:true,/);
  // Worker resume gate: the recording lands between the probe and the
  // verdict handling. Since the provider-joint fix (Dec 27, 2026) the
  // gate classifies before it throws: a transient verdict (the model
  // busy or cold-starting — request_failed or a gateway-class status)
  // defers through PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE, the same
  // channel as a deferred inference turn; only a non-transient verdict
  // reaches the OWNED_MODEL_NOT_READY throw.
  assert.match(repair, /await recordModelReadiness\(health,probeStartedAt\);\s+if\(!health\.verified\)\{[\s\S]*?if\(transient\)\{deferredInference=Error\('PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE'\);throw deferredInference;\}\s+throw Error\('PARIS_PATCH_FAILED: OWNED_MODEL_NOT_READY'\);/);
});

test('a GPU-tier probe verdict records under the GPU provider label', () => {
  const obs = modelReadinessObservation({ verified: true, status: 'reachable', tier: 'gpu' }, 250);
  assert.equal(obs.provider, OWNED_MODEL_GPU_PROVIDER);
  assert.equal(obs.status, 'completed');
  // A CPU-tier (or tier-less) verdict keeps the label the series has
  // always used — no series break for existing readers.
  const cpu = modelReadinessObservation({ verified: true, status: 'reachable', tier: 'cpu' }, 250);
  assert.equal(cpu.provider, OWNED_MODEL_PROVIDER);
  const unTiered = modelReadinessObservation({ verified: true, status: 'reachable' }, 250);
  assert.equal(unTiered.provider, OWNED_MODEL_PROVIDER);
});

test('the recorder persists through the existing supervision writer, storing no secrets', () => {
  assert.match(repair, /const \{recordParisObservation\}=await import\('@\/lib\/ai\/runtime\/supervision'\);/);
  assert.match(repair, /await recordParisObservation\(modelReadinessObservation\(health,Date\.now\(\)-startedAt\)\);/);
});
