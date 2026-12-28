import test from 'node:test';
import assert from 'node:assert/strict';
import {
  websiteGenerationFailureClass,
  websiteGenerationRepairFingerprint,
  websiteGenerationRepairObservations,
} from './website-generation-repair-events.mjs';

const jobId = '57f5c9a9-d43e-4e50-b94d-ab3cf35800f3';
const validationJob = {
  id: jobId,
  status: 'failed',
  error: 'PARIS generated a draft that failed website validation. No credits were charged.',
};

test('the finishing validation classes are repair-eligible', () => {
  assert.equal(websiteGenerationFailureClass(validationJob.error), 'validation');
  assert.equal(
    websiteGenerationFailureClass('PARIS could not generate a validated website draft. No credits were charged.'),
    'validation',
  );
  assert.equal(websiteGenerationFailureClass('Invalid website presentation configuration.'), 'validation');
});

test('user-state conflicts and transport failures file nothing', () => {
  assert.equal(
    websiteGenerationFailureClass('The website draft changed after generation was requested. Refresh before trying again. No credits were charged.'),
    null,
  );
  assert.equal(websiteGenerationFailureClass('RemoteDisconnected: Remote end closed connection without response'), null);
  assert.equal(websiteGenerationFailureClass('GENERATION_DEADLINE_EXCEEDED'), null);
  assert.equal(websiteGenerationFailureClass(''), null);
  assert.equal(websiteGenerationFailureClass(null), null);
  assert.equal(websiteGenerationFailureClass(undefined), null);
  assert.equal(websiteGenerationFailureClass(42), null);
});

test('an eligible failed job becomes one observation with a stable fingerprint and a diagnostic goal', () => {
  const observations = websiteGenerationRepairObservations([validationJob]);
  assert.equal(observations.length, 1);
  assert.equal(observations[0].jobId, jobId);
  assert.equal(observations[0].fingerprint, `website-generation:${jobId}:validation`);
  assert.equal(websiteGenerationRepairFingerprint(jobId), observations[0].fingerprint);
  assert.match(observations[0].goal, /failed website builder generation job 57f5c9a9-d43e-4e50-b94d-ab3cf35800f3/);
  assert.match(observations[0].goal, /untrusted diagnostic data/);
  assert.match(observations[0].goal, /failed website validation/);
  assert.match(observations[0].goal, /add a regression test/);
  assert.match(observations[0].goal, /stop blocked/);
});

test('ineligible, malformed and duplicate rows are skipped without throwing', () => {
  const observations = websiteGenerationRepairObservations([
    validationJob,
    validationJob,
    { ...validationJob, id: 'a132b4d5-74f8-4579-8ac6-772ab53a214a', error: 'The website draft changed after generation was requested. Refresh before trying again. No credits were charged.' },
    { ...validationJob, id: 'a72ec34c-5497-4bf6-ad9c-0982e6341de0', status: 'completed', error: null },
    { ...validationJob, id: 'not-a-uuid' },
    { status: 'failed', error: validationJob.error },
    { ...validationJob, id: '3eb84a5b-4d10-4dfd-b8b8-6f6821ea5676', error: null },
    null,
    undefined,
    'failed',
  ]);
  assert.deepEqual(observations.map((o) => o.jobId), [jobId]);
  assert.deepEqual(websiteGenerationRepairObservations([]), []);
  assert.deepEqual(websiteGenerationRepairObservations(null), []);
  assert.deepEqual(websiteGenerationRepairObservations(undefined), []);
});
