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

// Put a supplementary Unicode character across each of the two slice boundaries.
const marker = '\n…[durable source excerpt omitted]…\n';
const available = 2400 - marker.length;
const headCut = Math.floor(available * 2 / 3);
const tailLength = available - headCut;
const unicodeExcerpt = 'h'.repeat(headCut - 1) + '😀' + 'x'.repeat(3000) + '🌐' + 't'.repeat(tailLength - 1);
const unicodeEntry = {...entry, excerpt: unicodeExcerpt};

test('checkpoint clipping never splits a surrogate pair at either boundary', () => {
  const [saved] = rememberVerifiedRepairSource([], unicodeEntry);
  assert.ok(saved.excerpt.isWellFormed());
  assert.equal(saved.excerpt, 'h'.repeat(headCut - 1) + marker + 't'.repeat(tailLength - 1));
  assert.ok(saved.excerpt.length <= 2400);
  const restored = JSON.parse(JSON.stringify([saved]));
  assert.deepEqual(restored, [saved]);
  assert.ok(repairPlannerObservations([], restored)[0].isWellFormed());
});

test('legacy evidence rendering clips both Unicode boundaries without corrupting UTF-8', () => {
  const [rendered] = repairPlannerObservations([], [unicodeEntry]);
  assert.ok(rendered.isWellFormed());
  assert.ok(rendered.endsWith('h'.repeat(headCut - 1) + marker + 't'.repeat(tailLength - 1)));
  assert.equal(Buffer.from(rendered, 'utf8').toString('utf8'), rendered);
});

test('complete supplementary characters adjacent to the cut are preserved', () => {
  const exact = 'h'.repeat(headCut - 2) + '😀' + 'x'.repeat(3000) + '🌐' + 't'.repeat(tailLength - 2);
  const [saved] = rememberVerifiedRepairSource([], {...entry, excerpt: exact});
  assert.equal(saved.excerpt, 'h'.repeat(headCut - 2) + '😀' + marker + '🌐' + 't'.repeat(tailLength - 2));
  assert.equal(saved.excerpt.length, 2400);
});
