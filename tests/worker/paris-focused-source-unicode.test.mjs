import test from 'node:test';
import assert from 'node:assert/strict';
import {focusedSourceExcerpt} from '../../lib/devstudio/paris-source-discovery.mjs';
import {rememberVerifiedRepairSource, repairPlannerObservations} from '../../lib/devstudio/paris-source-evidence.mjs';

const marker = '\n…[source excerpt omitted]…\n';
const malformed = /[\uD800-\uDFFF]/u;
function sourceWithPairs(length, positions, anchor) {
  const units = Array(length).fill('x');
  if (anchor !== undefined) units.splice(anchor, 12, ...'REPAIR_ERROR');
  for (const position of positions) units.splice(position - 1, 2, '\uD83D', '\uDE80');
  return units.join('');
}

test('head and tail fallback cuts preserve valid UTF-16 and the read budget', () => {
  const limit = 16000, length = 24000;
  const source = sourceWithPairs(length, [limit / 2 - marker.length, length - limit / 2]);
  const excerpt = focusedSourceExcerpt(source, '', limit);
  assert.doesNotMatch(excerpt, malformed);
  assert.ok(excerpt.length <= limit);
  assert.equal(excerpt.split(marker).length, 2);
});

test('focused middle window preserves the diagnostic anchor and Unicode at every cut', () => {
  const limit = 16000, length = 40000, anchor = 16000;
  const header = 512, tail = 2000, start = anchor - 512;
  const window = limit - header - tail - marker.length * 2;
  const source = sourceWithPairs(length, [header, start, start + window, length - tail], anchor);
  const excerpt = focusedSourceExcerpt(source, 'REPAIR_ERROR', limit);
  assert.doesNotMatch(excerpt, malformed);
  assert.match(excerpt, /REPAIR_ERROR/);
  assert.ok(excerpt.length <= limit);
  assert.equal(excerpt.split(marker).length, 3);
});

test('controller read evidence survives durable checkpoint and planner observation', () => {
  const source = sourceWithPairs(3600, [1200 - marker.length, 2400]);
  const excerpt = focusedSourceExcerpt(source, '', 2400);
  const saved = rememberVerifiedRepairSource([], {path:'lib/fixture.ts', sha:'a'.repeat(40), excerpt});
  const [observation] = repairPlannerObservations([], saved);
  assert.doesNotMatch(observation, malformed);
  assert.match(observation, /VERIFIED_SOURCE lib\/fixture.ts/);
  assert.ok(saved[0].excerpt.length <= 2400);
});

test('short untruncated source remains byte-exact', () => {
  const source = 'export const label = "🚀";';
  assert.equal(focusedSourceExcerpt(source, '', 100), source);
});
