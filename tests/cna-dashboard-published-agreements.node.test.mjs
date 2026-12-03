import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const root = '../apps/lms/app/program-holder/';
const read = path => readFileSync(new URL(root + path + '/page.tsx', import.meta.url), 'utf8');
test('CNA dashboard requires the approved revision and hides static drafts', () => {
  const page = read('agreements');
  assert.doesNotMatch(page, /achieve-onboarding-forms\.json|forms\.map/);
  assert.match(page, /const hasPublishedPacket = Boolean\(packet\?\.signingArtifactComplete && revisionId && approved\)/);
  assert.match(page, /hasPublishedPacket && packet \? <p[^>]+>\{packet\.nda\}/);
  assert.match(page, /hasPublishedPacket && packet && revisionId && !ndaSigned && context\.mode === 'holder'/);
});
test('CNA MOU requires a published revision without hiding a valid signature receipt', () => {
  const page = read('sign-mou');
  assert.match(page, /packet\?\.signingArtifactComplete && revisionId && \(approvalReady \|\| signed\) && <section/);
  assert.match(page, /Your Program Holder MOU is recorded as signed/);
});
