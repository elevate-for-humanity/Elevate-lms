import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Automotive program wiring + ASE claim accuracy (Dec 13, 2026).
//
// Elizabeth Greene directed that the automotive training course be wired
// end to end and that advertised ASE offerings match the records. The
// records establish: ASE Entry-Level test proctoring via BrightShift
// (proctor confirmation, Jun 18, 2026), ASE T-Series exam prep inside the
// Diesel Mechanic program, and no professional A-series administration
// and no $49 ASE fee anywhere. These tests pin the site source to those
// facts and pin the Diesel Mechanic program's catalog/enrollment wiring.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(repoRoot, rel), 'utf8');

test('Diesel Mechanic is registered in the static program catalog', () => {
  const index = read('data/programs/index.ts');
  assert.match(index, /import \{ DIESEL_MECHANIC \} from '\.\/diesel-mechanic';/);
  assert.match(index, /STATIC_PROGRAMS[\s\S]*?DIESEL_MECHANIC/);
});

test('Diesel Mechanic carries the partner-delivered enrollment wiring', () => {
  const diesel = read('data/programs/diesel-mechanic.ts');
  assert.match(diesel, /deliveryModel: 'partner'/);
  assert.match(diesel, /enrollmentType: 'internal'/);
  // No LMS course content exists for diesel; the record must not promise
  // LMS access by declaring a course slug field.
  assert.doesNotMatch(diesel, /^\s*lmsCourseSlug:/m);
});

test('Diesel Mechanic is an active apply program in the registry', () => {
  const registry = read('lib/program-registry.ts');
  assert.match(
    registry,
    /slug:\s*'diesel-mechanic'[\s\S]{0,200}?active:\s*true/,
  );
});

test('the ASE testing card claims only the evidenced scope', () => {
  const testing = read('components/testing/TestingCenter.tsx');
  assert.match(testing, /National Institute for Automotive Service Excellence/);
  assert.match(testing, /ASE Entry-Level Certification/);
  assert.match(testing, /ASE T-Series Exam Prep/);
  assert.doesNotMatch(testing, /\(NISE\)/);
  assert.doesNotMatch(testing, /examFee: '\$49'/);
  assert.doesNotMatch(testing, /A1 - Engine Repair/);
  assert.doesNotMatch(testing, /A8 - Engine Performance/);
});

test('the standards page advertises only integrations with implementations', () => {
  const page = read('apps/marketing/app/platform/standards/page.tsx');
  const start = page.indexOf('const integrationPartners');
  const end = page.indexOf('];', start);
  assert.ok(start !== -1 && end !== -1, 'integrationPartners array not found');
  const block = page.slice(start, end);
  assert.match(block, /Zoom/);
  assert.match(block, /Salesforce/);
  assert.match(block, /Google Workspace/);
  assert.match(block, /Microsoft Teams/);
  assert.doesNotMatch(block, /Workday/);
  assert.doesNotMatch(block, /'ADP'/);
  assert.doesNotMatch(block, /LinkedIn Learning/);
  assert.doesNotMatch(block, /Articulate/);
});
