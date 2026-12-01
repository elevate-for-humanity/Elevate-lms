import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';

const source = (path) => readFileSync(new URL('../../'+path, import.meta.url),'utf8');

test('default HVAC links use the active EPA 608 course rather than retired course', () => {
  const ids=source('lib/courses/hvac-uuids.ts');
  assert.match(ids, /export const HVAC_COURSE_ID = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201'/);
  assert.match(ids, /export const LEGACY_HVAC_COURSE_ID = '0ba9a61c-1f1b-4019-be6f-90e92eba2bc0'/);
});

test('runtime HVAC resolution must reject inactive, unpublished or unavailable replacements', () => {
  const resolver=source('lib/courses/resolvers.ts');
  const functionSource=resolver.slice(resolver.indexOf('export async function findPublishedHvacCourseId()'),resolver.indexOf('export async function resolveHvacProgramId()'));
  assert.match(functionSource, /\.eq\('slug', 'epa608-replacement-20261019'\)/);
  assert.match(functionSource, /\.eq\('is_active', true\)/);
  assert.match(functionSource, /\.eq\('status', 'published'\)/);
  assert.match(functionSource, /ACTIVE_HVAC_COURSE_NOT_AVAILABLE/);
  assert.doesNotMatch(functionSource, /0ba9a61c-1f1b-4019-be6f-90e92eba2bc0/);
});

test('the HVAC course landing uses the active runtime course resolver', () => {
  const page = source('apps/lms/app/programs/hvac-technician/course/page.tsx');
  assert.match(page, /await findPublishedHvacCourseId\(\)/);
  assert.match(page, /\.eq\('id', activeCourseId\)/);
  assert.doesNotMatch(page, /\.eq\('slug', 'hvac-technician'\)/);
});

test('the learner page checks sign-in, publication, and enrollment before loading course content', () => {
  const page = source('apps/lms/app/programs/hvac-technician/course/page.tsx');
  const firstProgressQuery = page.indexOf(".from('lesson_progress')");
  assert.ok(firstProgressQuery > 0);
  const guards = page.slice(0, firstProgressQuery);
  assert.match(guards, /if \(!user\) redirect/);
  assert.match(guards, /if \(!course\)[\s\S]+HVAC course is not published yet/);
  assert.match(guards, /\.from\('course_enrollments'\)[\s\S]+\.eq\('student_id', user.id\)[\s\S]+\.eq\('course_id', course.id\)[\s\S]+\.in\('status', accessStatuses\)[\s\S]+\.is\('revoked_at', null\)/);
  assert.match(guards, /resolveCourseEnrollment\(user.id, course.id\)[\s\S]+HvacEnrollmentRequired/);
});

test('a not-enrolled learner sees the enrollment-required state on the course page, never a 404', () => {
  const page = source('apps/lms/app/programs/hvac-technician/course/page.tsx');
  assert.doesNotMatch(page, /notFound/);
  assert.match(page, /HvacEnrollmentRequired/);
  assert.match(page, /variant="course"/);
  assert.match(page, /buildHvacModulePreview\(previewModules, previewLessons\)/);
});

test('the enrollment-required state previews the course and links to enrollment', () => {
  const locked = source('apps/lms/app/programs/hvac-technician/HvacEnrollmentRequired.tsx');
  assert.match(locked, /Enrollment required/);
  assert.match(locked, /\/lms\/courses\/\$\{courseId\}\/enroll/);
  assert.match(locked, /What&apos;s in this course/);
  assert.doesNotMatch(locked, /notFound|redirect\(/);
});

test('the EPA 608 practice page renders in-place states instead of 404ing or bouncing to the dashboard', () => {
  const page = source('apps/lms/app/programs/hvac-technician/practice/page.tsx');
  assert.doesNotMatch(page, /notFound/);
  assert.doesNotMatch(page, /redirect\('\/lms\/dashboard'\)/);
  assert.match(page, /HVAC course is not published yet/);
  assert.match(page, /HvacEnrollmentRequired/);
  assert.match(page, /variant="practice"/);
  assert.match(page, /if \(!user\) redirect\('\/login\?next=\/programs\/hvac-technician\/practice'\)/);
});

test('the HVAC parent segment renders the course-home entry', () => {
  const path = 'apps/lms/app/programs/hvac-technician/page.tsx';
  assert.ok(existsSync(new URL('../../'+path, import.meta.url)));
  const page = source(path);
  assert.match(page, /import HvacCoursePage from '\.\/course\/page'/);
  assert.match(page, /export default HvacCoursePage/);
});

test('the LMS app implements /store/orders with the buyer-bound order history', () => {
  const path = 'apps/lms/app/store/orders/page.tsx';
  assert.ok(existsSync(new URL('../../'+path, import.meta.url)));
  const page = source(path);
  assert.match(page, /redirect\(`\/login\?redirect=\$\{encodeURIComponent\(returnPath\)\}`\)/);
  assert.match(page, /\.from\('store_orders'\)/);
  assert.match(page, /\.eq\('user_id', user\.id\)/);
  assert.match(page, /\.limit\(50\)/);
  assert.match(page, /order_id/);
  assert.match(page, /\.from\('user_entitlements'\)/);
  assert.match(page, /\.limit\(100\)/);
  assert.match(page, /My purchases/);
  assert.match(page, /hvacPurchasedCourseHref/);
  assert.match(page, /workbookAccessHref/);
});

test('the LMS root not-found boundary links students onward', () => {
  const path = 'apps/lms/app/not-found.tsx';
  assert.ok(existsSync(new URL('../../'+path, import.meta.url)));
  const page = source(path);
  assert.match(page, /This page isn(?:&apos;|')t available/);
  assert.match(page, /\/lms\/dashboard/);
  assert.match(page, /\/lms\/courses/);
  assert.match(page, /https:\/\/www\.elevateforhumanity\.org\/programs/);
  assert.match(page, /https:\/\/www\.elevateforhumanity\.org\/apply/);
  assert.match(page, /support@elevateforhumanity\.org/);
});
