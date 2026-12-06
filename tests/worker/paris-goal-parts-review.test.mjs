import test from 'node:test';
import assert from 'node:assert/strict';
import {extractGoalParts, goalPartAddressedByWrite} from '../../lib/devstudio/paris-goal-parts.mjs';

const migration = extractGoalParts('FIX (bounded):\n1. New migration revising claim_video_jobs: change the claim predicate.\n2. Tests: unit coverage for claim_video_jobs')[0];
const migrationWrite = text => ({type: 'create', path: 'supabase/migrations/20261206160000_claim_video_jobs.sql', text});
test('schema-qualified and quoted exact SQL identifiers address a migration goal', () => {
  for (const name of ['claim_video_jobs', 'public.claim_video_jobs', 'public."claim_video_jobs"', '"public"."claim_video_jobs"']) {
    assert.equal(goalPartAddressedByWrite(migration, migrationWrite(`CREATE OR REPLACE FUNCTION ${name}() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;`)), true, name);
  }
});
test('longer identifiers and other artifacts do not address the migration', () => {
  for (const name of ['public.claim_video_jobs_v2', 'public.preclaim_video_jobs', 'public."claim_video_jobs_v2"', 'public.claim_video_jobs$other']) {
    assert.equal(goalPartAddressedByWrite(migration, migrationWrite(`CREATE FUNCTION ${name}() RETURNS void LANGUAGE sql AS $$ SELECT 1 $$;`)), false, name);
  }
  assert.equal(goalPartAddressedByWrite(migration, {...migrationWrite('public.claim_video_jobs'), type: 'replace'}), false);
});
const items = '1. Edit lib/video/review.ts to call renderReview correctly\n2. Edit lib/video/upload.ts to call enforceUploadQuality correctly';
test('a short introduction does not hide the required changes', () => {
  const parts = extractGoalParts(`REQUIRED CHANGES:\nMake the changes in this order.\n\n${items}`);
  assert.deepEqual(parts.map(p=>p.paths[0]), ['lib/video/review.ts','lib/video/upload.ts']);
});
test('intervening diagnostic and other section headers do not bind unrelated lists', () => {
  for (const header of ['DIAGNOSTIC:', 'Diagnostic findings:', 'ACCEPTANCE: verify independently', 'Context:']) {
    assert.deepEqual(extractGoalParts(`REQUIRED CHANGES:\n${header}\nMake the checks in this order.\n${items}`), [], header);
  }
  assert.deepEqual(extractGoalParts(`DIAGNOSTIC FINDINGS:\nThese are observations.\n${items}`), []);
});
test('a direct directive still works and a single fallback item does not bind', () => {
  assert.equal(extractGoalParts(`FIX:\n${items}`).length, 2);
  assert.deepEqual(extractGoalParts('REQUIRED CHANGES:\nPlease apply it.\n1. Edit lib/video/review.ts to call renderReview'), []);
});
