/**
 * Admission-route classification for the learner workspace layout.
 *
 * Routes a learner must be able to reach BEFORE (and regardless of whether)
 * the paid-and-approved admission check passes: the application, payment,
 * documents, agreements, onboarding steps, handbook, orientation, and the
 * legal documents those steps present. The (app) layout skips the admission
 * gate for these routes only.
 *
 * Matching is prefix-aware: a listed route covers itself and every route
 * nested under it ('/lms/onboarding' covers '/lms/onboarding/orientation'
 * and '/lms/onboarding/handbook'). The previous exact-match list exempted
 * '/lms/orientation' but NOT '/lms/onboarding/orientation' — the checklist's
 * own orientation step target — so following the checklist put a learner
 * through the full admission gate that the direct link skipped, and a learner
 * with any gate field incomplete was bounced to /lms/access-pending by the
 * checklist while the direct address let them through. The trailing slash in
 * the prefix test keeps lookalike routes ('/lms/profiles',
 * '/lms/enrollment-pending') OUT: only a real path boundary matches.
 */
export const ADMISSION_ROUTES = [
  '/lms/payments',
  '/lms/enroll',
  '/lms/apply',
  '/lms/documents',
  '/lms/agreements',
  '/lms/onboarding',
  '/lms/profile',
  '/lms/handbook',
  '/lms/orientation',
  '/lms/legal/enrollment-agreement',
  '/lms/legal/student-handbook',
  '/lms/legal/privacy',
  '/lms/legal/student-mou',
  '/lms/legal/apprenticeship-agreement',
];

export function isAdmissionRoute(pathname) {
  if (typeof pathname !== 'string' || pathname.length === 0) return false;
  return ADMISSION_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}
