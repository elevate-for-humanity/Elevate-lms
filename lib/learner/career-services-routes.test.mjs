import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCareerServicesRoute, CAREER_SERVICES_ROUTES } from './career-services-routes.mjs';
import { isAdmissionRoute } from './admission-routes.mjs';

test('every listed career-services route matches itself exactly', () => {
  for (const route of CAREER_SERVICES_ROUTES) {
    assert.equal(isCareerServicesRoute(route), true, route);
  }
});

test('nested career-services steps are covered by their parent route', () => {
  assert.equal(isCareerServicesRoute('/lms/career/job-ready'), true);
  assert.equal(isCareerServicesRoute('/lms/jobs/123'), true);
  assert.equal(isCareerServicesRoute('/lms/placement/board'), true);
  assert.equal(isCareerServicesRoute('/lms/resume-builder/edit'), true);
});

test('protected learner surfaces are NOT career-services routes', () => {
  for (const path of [
    '/lms/dashboard',
    '/lms',
    '/lms/courses',
    '/lms/access-pending',
    '/lms/certificates',
    '/lms/workbooks/bookkeeping',
    '/lms/assignments',
    '/lms/grades',
  ]) {
    assert.equal(isCareerServicesRoute(path), false, path);
  }
});

test('lookalike prefixes do not leak through the boundary check', () => {
  assert.equal(isCareerServicesRoute('/lms/careers'), false);
  assert.equal(isCareerServicesRoute('/lms/job'), false);
  assert.equal(isCareerServicesRoute('/lms/placements'), false);
  assert.equal(isCareerServicesRoute('/lms/resume'), false);
});

test('career-services routes are not reclassified as admission routes', () => {
  // The two exemptions are distinct: admission routes skip every check,
  // career-services routes skip only the paid-and-approved prongs and
  // still require an active-or-completed, unrevoked enrollment.
  for (const route of CAREER_SERVICES_ROUTES) {
    assert.equal(isAdmissionRoute(route), false, route);
  }
});

test('degenerate inputs fail closed', () => {
  assert.equal(isCareerServicesRoute(''), false);
  assert.equal(isCareerServicesRoute(undefined), false);
  assert.equal(isCareerServicesRoute(null), false);
});
