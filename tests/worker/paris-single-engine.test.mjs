import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PARIS_ENGINE_ID,
  PARIS_MEMORY_STORE,
  PARIS_SURFACES,
  resolveParisEngine,
  resolveParisInferenceBackend,
  buildParisMemoryScope,
  createParisMemory,
  createInMemoryParisStore,
} from '../../lib/ai/paris-engine.mjs';
import { extractGoalParts, missingGoalParts } from '../../lib/devstudio/paris-goal-parts.mjs';
import { prebuiltCandidateCompletion } from '../../lib/ai/runtime/code-repair-policy.mjs';

// (1) Every Paris entry point resolves to the single engine.
test('all Paris surfaces resolve to one engine, one identity, one memory store', () => {
  assert.deepEqual([...PARIS_SURFACES].sort(), ['admissions', 'devstudio-repair', 'portal']);
  const engines = PARIS_SURFACES.map((surface) => resolveParisEngine(surface));
  for (const engine of engines) {
    assert.equal(engine.engineId, PARIS_ENGINE_ID);
    assert.equal(engine.identity, 'PARIS');
    assert.equal(engine.memoryStore, PARIS_MEMORY_STORE);
    assert.equal(engine.memoryStore, 'ai_conversation_memory');
    assert.equal(engine.inferenceConfigEnv, 'PARIS_INFERENCE_BACKEND');
  }
  assert.throws(() => resolveParisEngine('some-other-agent'), /UNKNOWN_PARIS_SURFACE/);
});

test('the three legacy surfaces are wired to the engine in source', () => {
  const portal = readFileSync(new URL('../../lib/ai/paris-ai.ts', import.meta.url), 'utf8');
  const memory = readFileSync(new URL('../../lib/paris/conversation-memory.ts', import.meta.url), 'utf8');
  const repair = readFileSync(new URL('../../lib/ai/runtime/code-repair.ts', import.meta.url), 'utf8');
  const admissions = readFileSync(new URL('../../lib/paris/admissions/interview-engine.ts', import.meta.url), 'utf8');
  for (const [name, src] of [['portal', portal], ['memory', memory], ['repair', repair], ['admissions', admissions]]) {
    assert.ok(src.includes('paris-engine'), `${name} surface must resolve through lib/ai/paris-engine`);
  }
});

// Inference backend comes from configuration only — never hard-coded.
test('inference backend is configuration, with provider-runtime as the unset default', () => {
  assert.equal(resolveParisInferenceBackend({}), 'provider-runtime');
  assert.equal(resolveParisInferenceBackend({ PARIS_INFERENCE_BACKEND: 'groq' }), 'groq');
  assert.equal(resolveParisInferenceBackend({ PARIS_INFERENCE_BACKEND: 'runpod' }), 'runpod');
  assert.throws(() => resolveParisInferenceBackend({ PARIS_INFERENCE_BACKEND: 'hardcoded-llm' }), /PARIS_INFERENCE_BACKEND_INVALID/);
});

// (2) A fact written via one surface is read back via another surface's path (same store).
test('memory written via the portal surface is read back via the admissions surface', async () => {
  const memory = createParisMemory(createInMemoryParisStore());
  const scope = buildParisMemoryScope({ tenantId: 'elevate', userId: 'user-1', conversationId: 'conv-0001' });
  await memory.remember(scope, 'portal', [{ role: 'user', content: 'My funding case manager is at WorkOne Indy.' }]);
  const viaAdmissions = await memory.recall(scope, 'admissions');
  assert.equal(viaAdmissions.length, 1);
  assert.equal(viaAdmissions[0].content, 'My funding case manager is at WorkOne Indy.');
  const viaRepair = await memory.recall(scope, 'devstudio-repair');
  assert.equal(viaRepair.length, 1);
});

// (3) Memory isolation between users and between tenants.
test('memory is isolated per user and per tenant', async () => {
  const memory = createParisMemory(createInMemoryParisStore());
  const alice = buildParisMemoryScope({ tenantId: 'elevate', userId: 'user-1', conversationId: 'conv-0001' });
  const otherUser = buildParisMemoryScope({ tenantId: 'elevate', userId: 'user-2', conversationId: 'conv-0001' });
  const otherTenant = buildParisMemoryScope({ tenantId: 'licensee-x', userId: 'user-1', conversationId: 'conv-0001' });
  await memory.remember(alice, 'portal', [{ role: 'user', content: 'private fact' }]);
  assert.deepEqual(await memory.recall(otherUser, 'portal'), []);
  assert.deepEqual(await memory.recall(otherTenant, 'portal'), []);
  assert.equal((await memory.recall(alice, 'portal')).length, 1);
  assert.notEqual(alice.sessionId, otherUser.sessionId);
  assert.notEqual(alice.sessionId, otherTenant.sessionId);
  assert.throws(() => buildParisMemoryScope({ tenantId: 'elevate', userId: '', conversationId: 'conv-0001' }), /PARIS_MEMORY_SCOPE_INVALID/);
});

// (4) The repair gates still refuse what they refused before unification.
test('repair completion gates still refuse unaddressed goal parts', () => {
  const goal = 'Fix the defect.\n\nFIX (bounded):\n1. lib/video/process-video-job.ts: run enforceMediaQuality in runClaimedVideoJob\n2. Tests: unit coverage for the inspection branch';
  const parts = extractGoalParts(goal);
  assert.ok(parts.length >= 1);
  assert.ok(missingGoalParts(parts, new Set()).length >= 1);
  const verdict = prebuiltCandidateCompletion(goal, [
    { filename: 'lib/unrelated.ts', status: 'modified', patch: '@@ -1 +1 @@\n+export const x = 1;' },
  ]);
  assert.ok(verdict.unaddressedParts.length >= 1, 'prebuilt candidate gate must refuse an unrelated diff');
  assert.equal(verdict.declaredParts, parts.length);
});

test('unregistered surfaces and inconsistent verified scope are rejected', async () => {
  assert.throws(() => resolveParisEngine('constructor'), /UNKNOWN_PARIS_SURFACE/);
  const memory = createParisMemory(createInMemoryParisStore());
  const scope = buildParisMemoryScope({tenantId:'elevate',userId:'owner',conversationId:'winter'});
  await assert.rejects(memory.recall({...scope, sessionId:'unrelated'}, 'portal'), /PARIS_MEMORY_SCOPE/);
});
