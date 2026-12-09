/**
 * Admission-route classification for the learner workspace layout.
 *
 * Routes a learner must be able to reach BEFORE (and regardless of whether)
 * the paid-and-approved admission check passes: the application, payment,
 * documents, agreements, onboarding steps, handbook, orientation, and the
 * legal documents those steps present. The (app) layout skips the admission
 * gate for these routes only.
 *
 * Two kinds of entries, because the route tree mixes both shapes:
 *
 * - EXACT routes match only themselves. Their parents have PROTECTED
 *   siblings: coursework and course materials live under /lms/apply,
 *   /lms/documents, and /lms/onboarding, and those nested routes must stay
 *   behind the admission gate. Prefix-matching the parents exempted
 *   '/lms/apply/coursework', '/lms/documents/course-materials', and
 *   '/lms/onboarding/coursework' — the CI failure on PR #3208's head
 *   (learner-admission-layout: "continues to deny protected route ...").
 *   The pre-admission steps under those parents are enumerated one by one
 *   ('/lms/apply/status', '/lms/documents/upload', the onboarding hub).
 *
 * - PREFIX routes match themselves and everything nested under them,
 *   because their whole subtree is pre-admission process: payments,
 *   enrollment, agreements, profile, handbook, orientation — including the
 *   onboarding step pages '/lms/onboarding/orientation' and
 *   '/lms/onboarding/handbook'. The checklist links orientation through
 *   '/lms/onboarding/orientation'; the original exact-match list exempted
 *   '/lms/orientation' but NOT that path, so following the checklist put a
 *   learner through the full admission gate the direct link skipped (the
 *   layout trap). The trailing slash in the prefix test keeps lookalike
 *   routes ('/lms/profiles', '/lms/enrollment-pending') OUT: only a real
 *   path boundary matches.
 */
export const ADMISSION_EXACT_ROUTES = [
  '/lms/apply',
  '/lms/apply/status',
  '/lms/documents',
  '/lms/documents/upload',
  // The upload page and endpoint independently verify program eligibility.
  '/lms/certification/upload',
  '/lms/onboarding',
  '/lms/legal/enrollment-agreement',
  '/lms/legal/student-handbook',
  '/lms/legal/privacy',
  '/lms/legal/student-mou',
  '/lms/legal/apprenticeship-agreement',
];

export const ADMISSION_PREFIX_ROUTES = [
  '/lms/payments',
  '/lms/enroll',
  '/lms/agreements',
  '/lms/profile',
  '/lms/handbook',
  '/lms/orientation',
  '/lms/onboarding/orientation',
  '/lms/onboarding/handbook',
];

/** Every admission route, exact and prefix roots together. */
export const ADMISSION_ROUTES = [
  ...ADMISSION_EXACT_ROUTES,
  ...ADMISSION_PREFIX_ROUTES,
];

export function isAdmissionRoute(pathname) {
  if (typeof pathname !== 'string' || pathname.length === 0) return false;
  if (ADMISSION_EXACT_ROUTES.includes(pathname)) return true;
  return ADMISSION_PREFIX_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}
