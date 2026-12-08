import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAdmissionRoute, ADMISSION_ROUTES } from './admission-routes.mjs';

test('every listed route matches itself exactly', () => {
  for (const route of ADMISSION_ROUTES) {
    assert.equal(isAdmissionRoute(route), true, route);
  }
});

test('the checklist orientation step target is an admission route (the trap)', () => {
  // /lms/onboarding/orientation serves the same orientation page as
  // /lms/orientation; the old exact-match list exempted only the latter.
  assert.equal(isAdmissionRoute('/lms/onboarding/orientation'), true);
  assert.equal(isAdmissionRoute('/lms/onboarding/handbook'), true);
  assert.equal(isAdmissionRoute('/lms/orientation'), true);
});

test('nested admissions steps are covered by their parent route', () => {
  assert.equal(isAdmissionRoute('/lms/apply/status'), true);
  assert.equal(isAdmissionRoute('/lms/documents/upload'), true);
  assert.equal(isAdmissionRoute('/lms/legal/enrollment-agreement'), true);
});

test('protected learner surfaces are NOT admission routes', () => {
  for (const path of [
    '/lms/dashboard',
    '/lms',
    '/lms/courses',
    '/lms/access-pending',
    '/lms/workbooks/bookkeeping',
    '/lms/certificates',
  ]) {
    assert.equal(isAdmissionRoute(path), false, path);
  }
});

test('coursework under pre-admission parents stays behind the gate', () => {
  // The parents /lms/apply, /lms/documents, /lms/onboarding are exact-only:
  // their coursework children are protected learner surfaces, not steps.
  assert.equal(isAdmissionRoute('/lms/apply/coursework'), false);
  assert.equal(isAdmissionRoute('/lms/documents/course-materials'), false);
  assert.equal(isAdmissionRoute('/lms/onboarding/coursework'), false);
});

test('lookalike prefixes do not leak through the boundary check', () => {
  assert.equal(isAdmissionRoute('/lms/profiles'), false);
  assert.equal(isAdmissionRoute('/lms/enrollment-pending'), false);
  assert.equal(isAdmissionRoute('/lms/orientations'), false);
  assert.equal(isAdmissionRoute('/lms/handbooks'), false);
});

test('degenerate inputs fail closed', () => {
  assert.equal(isAdmissionRoute(''), false);
  assert.equal(isAdmissionRoute(undefined), false);
  assert.equal(isAdmissionRoute(null), false);
});
