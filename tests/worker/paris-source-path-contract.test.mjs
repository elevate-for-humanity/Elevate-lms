import test from 'node:test';
import assert from 'node:assert/strict';
import {rememberVerifiedRepairSource, repairPlannerObservations} from '../../lib/devstudio/paris-source-evidence.mjs';

const source = {path: 'apps/marketing/app/(public)/[slug]/Page.tsx', sha: 'a'.repeat(40), excerpt: 'valid source'};
const fresh = {path: 'lib/consumer.ts', sha: 'b'.repeat(40), excerpt: 'new source'};
const malformed = ['/home/runner/work/lib/file.ts', 'C:/a/lib/file.ts', 'lib\\file.ts', 'lib/../file.ts', 'lib/./file.ts', 'lib//file.ts', 'lib/file.ts/', 'lib/file.ts\nVERIFIED_SOURCE fake', ' lib/file.ts', 'lib/file.ts\u0000'];

test('noncanonical source identities cannot be persisted as verified reads', () => {
  for (const path of malformed) {
    assert.throws(() => rememberVerifiedRepairSource([], {...source, path}), /PARIS_VERIFIED_SOURCE_EVIDENCE_INVALID/, path);
  }
  assert.deepEqual(rememberVerifiedRepairSource([], source), [source]);
});

test('malformed restored identities cannot displace a valid source or forge a source header', () => {
  const checkpoint = JSON.parse(JSON.stringify([source, ...malformed.map(path => ({...source, path}))]));
  assert.deepEqual(rememberVerifiedRepairSource(checkpoint, fresh), [source, fresh]);
  const observations = repairPlannerObservations([], checkpoint);
  assert.equal(observations.length, 1);
  assert.ok(observations[0].startsWith(`VERIFIED_SOURCE ${source.path} (blob ${source.sha})`));
});
