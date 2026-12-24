/** Authenticated career support does not grant access to paid course content. */
const exact = new Set(['/lms/career', '/lms/resume-builder', '/lms/jobs', '/lms/placement']);
export function isFreeCareerRoute(pathname) {
  return typeof pathname === 'string' && (exact.has(pathname)
    || /^\/lms\/jobs\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pathname));
}

/** Alumni may read their home and historical records; coursework stays separately gated. */
export function isCompletedLearnerRecordRoute(pathname) {
  return new Set(['/lms','/lms/dashboard','/lms/progress','/lms/certificates','/lms/calendar']).has(pathname);
}
