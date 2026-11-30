import test from 'node:test';
import assert from 'node:assert/strict';
import {rememberVerifiedRepairSource, discardChangedRepairSource, repairPlannerObservations} from '../../lib/devstudio/paris-source-evidence.mjs';

const path = 'lib/example.ts';
const sha = 'a'.repeat(40);
const head = 'export function repair() {\n';
const tail = '\nreturn validateExactReplacement();\n}';
const excerpt = head + 'x'.repeat(5000) + tail;
const entry = {path, sha, excerpt};

test('durable source retains the verified end of a large read and labels the omitted region', () => {
  const [saved] = rememberVerifiedRepairSource([], entry);
  assert.equal(saved.path, path);
  assert.equal(saved.sha, sha);
  assert.ok(saved.excerpt.startsWith(head));
  assert.ok(saved.excerpt.endsWith(tail));
  assert.match(saved.excerpt, /durable source excerpt omitted/);
  assert.ok(saved.excerpt.length <= 2400);
});

test('legacy oversized evidence is bounded without losing its tail when rendered', () => {
  const [observation] = repairPlannerObservations([], [entry]);
  assert.ok(observation.startsWith(`VERIFIED_SOURCE ${path} (blob ${sha})`));
  assert.ok(observation.endsWith(tail));
  assert.match(observation, /durable source excerpt omitted/);
});

test('checkpoint roundtrip preserves source after unrelated observations roll over and invalidates it after a write', () => {
  const saved = JSON.parse(JSON.stringify(rememberVerifiedRepairSource([], entry)));
  const observations = Array.from({length: 12}, (_, i) => `SEARCH ${i}`);
  const rendered = repairPlannerObservations(observations, saved);
  assert.equal(rendered.length, 7);
  assert.ok(rendered.at(-1).endsWith(tail));
  assert.deepEqual(repairPlannerObservations(observations, discardChangedRepairSource(saved, path)), observations.slice(-6));
});

test('short excerpts, two-file limit and same-path replacement remain intact', () => {
  const short = {path, sha, excerpt: 'export const value = 1;'};
  const first = rememberVerifiedRepairSource([], short);
  assert.deepEqual(first, [short]);
  const second = rememberVerifiedRepairSource(first, {...short, path: 'lib/other.ts'});
  const revised = {...short, sha: 'b'.repeat(40), excerpt: 'export const value = 2;'};
  assert.deepEqual(rememberVerifiedRepairSource(second, revised), [second[1], revised]);
  assert.equal(rememberVerifiedRepairSource(second, {...short, path: 'lib/third.ts'}).length, 2);
  assert.throws(() => rememberVerifiedRepairSource([], {...short, sha: 'bad'}), /PARIS_VERIFIED_SOURCE_EVIDENCE_INVALID/);
});
