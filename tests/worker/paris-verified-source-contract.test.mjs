import test from 'node:test';
import assert from 'node:assert/strict';
import {rememberVerifiedRepairSource, repairPlannerObservations} from '../../lib/devstudio/paris-source-evidence.mjs';

const valid = {path: 'lib/producer.ts', sha: 'a'.repeat(40), excerpt: 'export const producer = true;'};
const next = {path: 'lib/consumer.ts', sha: 'b'.repeat(40), excerpt: 'export const consumer = true;'};
const malformed = [
  {...valid, path: 'lib/array.ts', sha: [valid.sha]},
  {...valid, path: 'lib/empty.ts', excerpt: ''},
  {...valid, path: ''},
];

test('new verified evidence requires an actual string blob SHA', () => {
  assert.throws(() => rememberVerifiedRepairSource([], malformed[0]), /PARIS_VERIFIED_SOURCE_EVIDENCE_INVALID/);
});

test('invalid checkpoint evidence cannot displace a valid source during a continuation', () => {
  const checkpoint = JSON.parse(JSON.stringify([valid, ...malformed]));
  assert.deepEqual(rememberVerifiedRepairSource(checkpoint, next), [valid, next]);
  const observations = repairPlannerObservations(['SEARCH producer'], checkpoint);
  assert.equal(observations.length, 2);
  assert.match(observations[1], /VERIFIED_SOURCE lib\/producer\.ts/);
});

test('legacy oversized entries are bounded again when persisting a new source', () => {
  const oversized = {...valid, excerpt: 'begin\n' + 'x'.repeat(5000) + '\nreturn exactReplacement();'};
  const [saved] = rememberVerifiedRepairSource([oversized], next);
  assert.ok(saved.excerpt.length <= 2400);
  assert.ok(saved.excerpt.endsWith('return exactReplacement();'));
  assert.match(saved.excerpt, /durable source excerpt omitted/);
});
