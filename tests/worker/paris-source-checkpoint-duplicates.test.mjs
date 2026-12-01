import test from 'node:test';
import assert from 'node:assert/strict';
import {rememberVerifiedRepairSource, repairPlannerObservations} from '../../lib/devstudio/paris-source-evidence.mjs';

const first = {path: 'lib/producer.ts', sha: 'a'.repeat(40), excerpt: 'old producer'};
const second = {path: 'lib/consumer.ts', sha: 'b'.repeat(40), excerpt: 'consumer'};
const latest = {...first, sha: 'c'.repeat(40), excerpt: 'new producer'};

test('duplicate restored paths cannot crowd out a distinct source or expose stale evidence', () => {
  const rendered = repairPlannerObservations([], [second, first, latest]);
  assert.equal(rendered.length, 2);
  assert.match(rendered[0], /lib\/consumer\.ts/);
  assert.match(rendered[1], /new producer$/);
  assert.ok(rendered.every(line => !line.includes('old producer')));
});

test('restored duplicate paths are deduplicated before enforcing the limit, preserving case', () => {
  const distinct = {...second, path: 'lib/Producer.ts'};
  const fresh = {...second, path: 'lib/new.ts'};
  const restored = [distinct, first, latest];
  const rendered = repairPlannerObservations([], restored);
  assert.match(rendered[0], /lib\/Producer\.ts/);
  assert.deepEqual(rememberVerifiedRepairSource(restored, fresh), [latest, fresh]);
  assert.deepEqual(rememberVerifiedRepairSource(restored, first), [distinct, first]);
});
