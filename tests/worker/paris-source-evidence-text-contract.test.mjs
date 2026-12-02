import test from 'node:test';
import assert from 'node:assert/strict';
import {rememberVerifiedRepairSource, repairPlannerObservations} from '../../lib/devstudio/paris-source-evidence.mjs';

const valid = {path:'lib/producer.ts', sha:'a'.repeat(40), excerpt:'export const label = "🚀";'};
const other = {path:'lib/consumer.ts', sha:'b'.repeat(40), excerpt:'export const ready = true;'};
const invalid = [
  {...valid, excerpt:'source\u0000binary'},
  {...valid, excerpt:'source\uD800'},
  {...valid, excerpt:'source\uDC00'},
  {...valid, path:'lib/bad\uD800.ts'},
];
test('rejects raw NUL and lone surrogates in fresh verified source evidence', () => {
  for (const entry of invalid) assert.throws(() => rememberVerifiedRepairSource([], entry), /PARIS_VERIFIED_SOURCE_EVIDENCE_INVALID/);
});
test('malformed restored evidence cannot replace an earlier valid read or consume a source slot', () => {
  const checkpoint=JSON.parse(JSON.stringify([valid, ...invalid]));
  assert.deepEqual(rememberVerifiedRepairSource(checkpoint, other), [valid, other]);
  const rendered=repairPlannerObservations([], checkpoint);
  assert.equal(rendered.length, 1);
  assert.ok(rendered[0].endsWith(valid.excerpt));
});
test('valid Unicode and literal escaped source notation remain exact', () => {
  const entry={...valid, path:'lib/🚀.ts', excerpt:'const x = "\\u0000"; // 🚀'};
  assert.deepEqual(rememberVerifiedRepairSource([], entry), [entry]);
  assert.ok(repairPlannerObservations([], [entry])[0].endsWith(entry.excerpt));
});
